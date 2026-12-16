use super::{
    post_queries::PostListProjection,
    post_read_cache::{Cache, Entry, Key, Loaded, Projection},
    *,
};
use crate::community::domain::{
    content_preference::{self, ContentTarget},
    public_post,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;

#[derive(sqlx::FromRow)]
struct Access {
    version: Uuid,
    authorized: bool,
    phone_verified: bool,
    checked_at: DateTime<Utc>,
    rows: sqlx::types::Json<Vec<ViewerRow>>,
}

#[derive(Deserialize)]
struct ViewerRow {
    id: Uuid,
    liked: bool,
    disliked: bool,
    author_active: bool,
    profile: serde_json::Map<String, Value>,
}

impl Repository {
    pub(super) async fn cached_first_page(
        &self,
        actor: &Actor,
        school: Uuid,
        page: &Page,
    ) -> Result<Option<Vec<Value>>> {
        let Some(cache) = &self.2 else {
            return Ok(None);
        };
        if actor.is_admin_browser() || !default_first_page(page) {
            return Ok(None);
        }

        match self
            .cached_projection(cache, actor, school, Projection::FirstPage)
            .await?
        {
            Some(rows) => Ok(Some(rows)),
            None => {
                let _permit = cache.permit().await?;
                Ok(Some(
                    self.post_list(actor, school, page.clone(), PostListProjection::Summary)
                        .await?,
                ))
            }
        }
    }

    pub(super) async fn cached_public_detail(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
    ) -> Result<Option<Value>> {
        let Some(cache) = &self.2 else {
            return Ok(None);
        };
        if actor.is_admin_browser() || !cache.detail_enabled() {
            return Ok(None);
        }

        let row = match self
            .cached_projection(cache, actor, school, Projection::Detail(post))
            .await?
        {
            Some(mut rows) => {
                let row = rows.pop().ok_or(Error::Unavailable)?;
                if row["state"] == "personally_hidden" {
                    row
                } else {
                    self.with_browse_count(actor, school, post, row).await
                }
            }
            None => {
                let _permit = cache.permit().await?;
                self.uncached_detail(actor, school, post).await?
            }
        };
        Ok(Some(row))
    }

    async fn cached_projection(
        &self,
        cache: &Cache,
        actor: &Actor,
        school: Uuid,
        projection: Projection,
    ) -> Result<Option<Vec<Value>>> {
        let mut access = self.post_cache_access(actor, school, &[]).await?;
        for _attempt in 0..2 {
            let key = Key {
                school,
                version: access.version,
                projection,
            };
            let loaded = cache
                .read(key.clone(), || self.load_post_projection(&key))
                .await;
            let entry = match loaded {
                Loaded::Found { entry, .. } => entry,
                Loaded::Missing => {
                    access = self.post_cache_access(actor, school, &[]).await?;
                    if access.version == key.version {
                        return Ok(None);
                    }
                    continue;
                }
                Loaded::Changed => {
                    access = self.post_cache_access(actor, school, &[]).await?;
                    continue;
                }
                Loaded::Failed(error) => return Err(error),
            };
            let ids = entry.rows.iter().map(post_id).collect::<Result<Vec<_>>>()?;
            access = self.post_cache_access(actor, school, &ids).await?;
            if access.version != key.version
                || entry.expires <= access.checked_at
                || entry.expires <= Utc::now()
            {
                continue;
            }
            return merge_rows(&entry, access, actor.id, school, projection);
        }
        metrics::counter!("linjian_post_cache_fallback_total", "kind" => projection.label())
            .increment(1);
        Err(Error::Unavailable)
    }

    async fn post_cache_access(&self, actor: &Actor, school: Uuid, ids: &[Uuid]) -> Result<Access> {
        let started = std::time::Instant::now();
        let result = sqlx::query_as::<_, Access>(include_str!("post_cache_access.sql"))
            .bind(school)
            .bind(actor.id)
            .bind(&actor.session_hash)
            .bind(ids)
            .fetch_optional(&self.0)
            .await;
        metrics::histogram!("linjian_post_cache_access_seconds")
            .record(started.elapsed().as_secs_f64());
        let access = result?.ok_or(Error::SchoolUnavailable)?;
        if !access.authorized {
            return Err(Error::Forbidden);
        }
        Ok(access)
    }

    async fn load_post_projection(&self, key: &Key) -> Result<Option<Entry>> {
        let mut transaction = self.0.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *transaction)
            .await?;
        let (version, created): (Uuid, DateTime<Utc>) = sqlx::query_as("SELECT coalesce((SELECT version FROM post_read_versions WHERE school_id=$1),'00000000-0000-0000-0000-000000000000'),transaction_timestamp()")
            .bind(key.school).fetch_one(&mut *transaction).await?;
        if version != key.version {
            return Err(Error::Conflict);
        }
        let mut expires = created + key.projection.ttl();
        let rows = match key.projection {
            Projection::FirstPage => {
                let next_publication: Option<DateTime<Utc>> = sqlx::query_scalar("SELECT min(display_published_at) FROM posts WHERE school_id=$1 AND created_via='seed' AND audience='public' AND audit_status='approved' AND visibility='visible' AND NOT admin_author_only AND display_published_at>transaction_timestamp()")
                    .bind(key.school).fetch_one(&mut *transaction).await?;
                if let Some(next_publication) = next_publication {
                    expires = expires.min(next_publication);
                }
                let raw: Vec<Value> = sqlx::query_scalar(include_str!("post_summaries.sql"))
                    .bind(key.school)
                    .bind(false)
                    .bind(None::<Uuid>)
                    .bind(None::<String>)
                    .bind(false)
                    .bind("%%")
                    .bind(11_i64)
                    .bind(0_i64)
                    .bind(None::<String>)
                    .bind(None::<String>)
                    .fetch_all(&mut *transaction)
                    .await?;
                raw.into_iter()
                    .map(public_post::project_summary)
                    .collect::<Result<Vec<_>>>()?
            }
            Projection::Detail(post) => {
                let row: Option<Value> = sqlx::query_scalar(include_str!("post_cache_detail.sql"))
                    .bind(key.school)
                    .bind(post)
                    .fetch_optional(&mut *transaction)
                    .await?;
                let Some(row) = row else { return Ok(None) };
                vec![public_post::project(row)?]
            }
        };
        transaction.commit().await?;
        Ok(Some(Entry {
            created,
            expires,
            rows,
        }))
    }
}

fn default_first_page(page: &Page) -> bool {
    page.page.unwrap_or(1) == 1
        && page.page_size == Some(10)
        && page.search.as_deref().unwrap_or("").is_empty()
        && page.status.is_none()
        && page.visibility.is_none()
        && !page.mine.unwrap_or(false)
        && page.kind.is_none()
        && page.tag.as_deref().unwrap_or("").is_empty()
}

fn post_id(row: &Value) -> Result<Uuid> {
    row["id"]
        .as_str()
        .and_then(|id| id.parse().ok())
        .ok_or(Error::Unavailable)
}

fn merge_rows(
    entry: &Entry,
    access: Access,
    actor: Uuid,
    school: Uuid,
    projection: Projection,
) -> Result<Option<Vec<Value>>> {
    if entry.rows.len() != access.rows.len() {
        return Ok(None);
    }
    let mut result = Vec::with_capacity(entry.rows.len());
    for (shared, viewer) in entry.rows.iter().zip(access.rows.0) {
        if post_id(shared)? != viewer.id || shared["school_id"] != json!(school) {
            return Ok(None);
        }
        if viewer.disliked
            && let Projection::Detail(_) = projection
        {
            result.push(content_preference::hidden(
                school,
                ContentTarget::Post,
                viewer.id,
            ));
            continue;
        }
        if viewer.disliked && !viewer.author_active {
            return Ok(None);
        }
        let mut row = shared.clone();
        row.as_object_mut()
            .ok_or(Error::Unavailable)?
            .extend(viewer.profile);
        match projection {
            Projection::FirstPage if viewer.disliked => {
                row["state"] = json!("personally_hidden");
                row["target_type"] = json!("post");
                row["target_id"] = json!(viewer.id);
                row = content_preference::folded(row);
            }
            Projection::FirstPage => {
                row["liked"] = json!(viewer.liked);
                row["can_interact"] = json!(true);
                row["can_share"] = json!(true);
                row["phone_verification_required"] = json!(!access.phone_verified);
            }
            Projection::Detail(_) if row["author_id"] == json!(actor) => {
                row["admin_author_only"] = json!(false)
            }
            Projection::Detail(_) => (),
        }
        result.push(row);
    }
    Ok(Some(result))
}
