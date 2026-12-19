use super::{Repository, post_content};
use crate::{
    business::{Actor, Error, Result, require, text},
    community::domain::{PostInput, post_management::*, review},
};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use uuid::Uuid;

pub(super) async fn live_post_reader(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Uuid,
) -> Result<()> {
    crate::schools::south::adapter::postgres::permissions::authorize(tx, a, s, "content.post.read")
        .await
}
pub(super) async fn guard(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Uuid,
    platform: bool,
) -> Result<()> {
    live_post_reader(tx, a, s).await?;
    if platform {
        a.platform()?;
        crate::schools::south::adapter::postgres::preview::platform(tx, a).await?;
    }
    crate::schools::south::adapter::postgres::profiles::share_active_school(tx, s).await
}

pub(super) async fn read_transaction(pool: &PgPool) -> Result<Transaction<'static, Postgres>> {
    crate::schools::south::adapter::postgres::preview::read_transaction(pool).await
}

pub(super) async fn guard_read(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Uuid,
    platform: bool,
) -> Result<()> {
    crate::schools::south::adapter::postgres::preview::authorize_read(
        tx,
        a,
        Some(s),
        "content.post.read",
    )
    .await?;
    if platform {
        a.platform()?;
        crate::schools::south::adapter::postgres::preview::platform_read(tx, a).await?;
    }
    let active: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM schools WHERE id=$1 AND active)")
            .bind(s)
            .fetch_one(&mut **tx)
            .await?;
    if active {
        Ok(())
    } else {
        Err(Error::SchoolUnavailable)
    }
}
const VIEW: &str = "jsonb_build_object('id',p.id,'school_id',p.school_id,'school_name',s.name,'author_id',p.author_id,'author_nickname',coalesce(nullif(btrim(u.nickname),''),nullif(btrim(a.display_name),''),'未知用户'),'title',p.title,'content',p.content,'images',linjian_post_image_urls(p.id),'tags',p.tags,'created_at',p.created_at,'audit_status',p.audit_status,'visibility',p.visibility,'audience',p.audience,'admin_author_only',p.admin_author_only,'revision',p.revision,'content_revision',p.content_revision,'is_top',p.is_top,'cover_image',linjian_post_image_urls(p.id)->>0,'created_via',p.created_via,'author_kind',a.account_kind,'seed_batch_id',p.seed_batch_id,'created_by',(SELECT created_by FROM post_seed_batches WHERE id=p.seed_batch_id),'display_published_at',p.display_published_at,'source_summary',(SELECT jsonb_build_object('id',o.id,'state',CASE WHEN o.delivery_state='accepted' THEN 'accepted' WHEN o.delivery_state='cancelled' THEN 'cancelled' WHEN o.delivery_state IN ('blocked','waiting_binding','waiting_configuration','paused') OR prep.state='blocked' THEN 'blocked' WHEN o.request_body IS NULL THEN 'preparing' ELSE 'processing' END,'created_at',o.created_at) FROM forum_outbox o LEFT JOIN forum_publication_preparations prep ON prep.event_id=o.id WHERE o.school_id=p.school_id AND o.post_id=p.id ORDER BY o.created_at DESC,o.id DESC LIMIT 1))||forum_decision_details(p.school_id,p.id,'post',p.content_revision,p.audit_status)";
const JOIN: &str = " FROM posts p JOIN schools s ON s.id=p.school_id LEFT JOIN accounts a ON a.id=p.author_id LEFT JOIN miniapp_users u ON u.account_id=p.author_id ";
fn decode(row: Value) -> Result<PostManagementView> {
    let mut row = crate::community::domain::post_text::project(row);
    row["review_digest"] = review::digest(&row)?.into();
    let source_summary = row.get("source_summary").filter(|v| !v.is_null()).cloned();
    row.as_object_mut()
        .ok_or(Error::Unavailable)?
        .remove("source_summary");
    let cover_image = row["cover_image"].as_str().map(str::to_owned);
    let admin_author_only = row
        .as_object_mut()
        .ok_or(Error::Unavailable)?
        .remove("admin_author_only")
        .and_then(|value| value.as_bool())
        .ok_or(Error::Unavailable)?;
    row.as_object_mut().unwrap().remove("cover_image");
    let created_via = row.as_object_mut().unwrap().remove("created_via").unwrap();
    let author_kind = row.as_object_mut().unwrap().remove("author_kind").unwrap();
    let seed_batch_id = row
        .as_object_mut()
        .unwrap()
        .remove("seed_batch_id")
        .unwrap();
    let created_by = row.as_object_mut().unwrap().remove("created_by").unwrap();
    let display_time = row
        .as_object_mut()
        .unwrap()
        .remove("display_published_at")
        .unwrap();
    Ok(PostManagementView {
        admin_author_only,
        created_via: serde_json::from_value(created_via).map_err(|_| Error::Unavailable)?,
        author_kind: serde_json::from_value(author_kind).map_err(|_| Error::Unavailable)?,
        seed_batch_id: serde_json::from_value(seed_batch_id).map_err(|_| Error::Unavailable)?,
        created_by: serde_json::from_value(created_by).map_err(|_| Error::Unavailable)?,
        display_published_at: serde_json::from_value(display_time)
            .map_err(|_| Error::Unavailable)?,
        post: serde_json::from_value(row).map_err(|_| Error::Unavailable)?,
        cover_image,
        source_summary,
    })
}
pub(super) async fn detail(
    conn: &mut PgConnection,
    s: Uuid,
    id: Uuid,
) -> Result<PostManagementView> {
    let row: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT {VIEW}{JOIN} WHERE p.school_id=$1 AND p.id=$2 AND p.visibility<>'deleted'"
    )))
    .bind(s)
    .bind(id)
    .fetch_optional(conn)
    .await?
    .ok_or(Error::NotFound)?;
    decode(row)
}
pub(super) async fn locked(
    tx: &mut Transaction<'_, Postgres>,
    s: Uuid,
    id: Uuid,
    revision: i64,
) -> Result<Value> {
    require(revision > 0, "版本号无效")?;
    let current:Value=sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' FOR UPDATE")
 .bind(s).bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    if current["revision"].as_i64() != Some(revision) {
        return Err(Error::Conflict);
    }
    Ok(current)
}
pub(super) async fn change(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    target: (Uuid, Uuid),
    revision: i64,
    status: Option<&str>,
    pin: Option<bool>,
    reason: &str,
) -> Result<Value> {
    change_linked(tx, a, target, revision, status, pin, (reason, None)).await
}

pub(super) async fn change_linked(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    target: (Uuid, Uuid),
    revision: i64,
    status: Option<&str>,
    pin: Option<bool>,
    audit: (&str, Option<Uuid>),
) -> Result<Value> {
    let (reason, disposition_id) = audit;
    let (s, id) = target;
    let previous = locked(tx, s, id, revision).await?;
    let status = status.unwrap_or(previous["visibility"].as_str().ok_or(Error::Unavailable)?);
    let pin = if status == "deleted" {
        false
    } else {
        pin.unwrap_or(previous["is_top"].as_bool().unwrap_or(false))
    };
    if previous["visibility"] == status && previous["is_top"] == pin {
        return Ok(previous);
    }
    let current:Value=sqlx::query_scalar("UPDATE posts SET visibility=$3,is_top=$4,revision=revision+1,updated_at=now() WHERE school_id=$1 AND id=$2 RETURNING linjian_post_document(posts)")
 .bind(s).bind(id).bind(status).bind(pin).fetch_one(&mut **tx).await?;
    let action = if status == "deleted" {
        "post.delete"
    } else if previous["visibility"] != status {
        "post.status"
    } else {
        "post.pin"
    };
    crate::audit::south::adapter::postgres::record(tx,a,s,action,id,json!({"previous_visibility":previous["visibility"],"visibility":status,"previous_is_top":previous["is_top"],"is_top":pin,"previous_revision":revision,"revision":current["revision"],"reason":reason,"disposition_id":disposition_id})).await?;
    Ok(current)
}
impl Repository {
    pub async fn management_list(
        &self,
        a: &Actor,
        s: Uuid,
        f: PostManagementFilters,
    ) -> Result<PostManagementPage> {
        f.validate()?;
        let mut tx = read_transaction(&self.0).await?;
        // A single snapshot binds the ordering token to exactly the returned page.
        guard_read(&mut tx, a, s, false).await?;
        let order_revision = sqlx::query_scalar(
            "SELECT coalesce((SELECT revision FROM post_order_versions WHERE school_id=$1),1)",
        )
        .bind(s)
        .fetch_one(&mut *tx)
        .await?;
        let (limit, offset) = f.pagination().fetch_bounds()?;
        let rows:Vec<Value>=sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT {VIEW}{JOIN} WHERE p.school_id=$1 AND p.visibility<>'deleted' AND ($2::text IS NULL OR $2='' OR p.audit_status=$2) AND ($3::text IS NULL OR $3='' OR p.visibility=$3) AND ($4::boolean IS NULL OR p.is_top=$4) AND ($5='' OR (a.lifecycle_state='active' AND (p.title ILIKE '%'||$5||'%' OR p.content ILIKE '%'||$5||'%' OR coalesce(nullif(btrim(u.nickname),''),a.display_name,'未知用户') ILIKE '%'||$5||'%'))) AND ($6::text IS NULL OR $6='' OR (a.lifecycle_state='active' AND p.tags ? $6)) AND ($7::timestamptz IS NULL OR p.created_at>=$7) AND ($8::timestamptz IS NULL OR p.created_at<=$8) AND ($11::text IS NULL OR $11='' OR p.created_via=$11) AND ($12::text IS NULL OR $12='' OR a.account_kind=$12) AND ($13::uuid IS NULL OR p.seed_batch_id=$13) AND ($14::timestamptz IS NULL OR p.display_published_at>=$14) AND ($15::timestamptz IS NULL OR p.display_published_at<=$15) ORDER BY p.is_top DESC,p.sort_order DESC,p.display_published_at DESC,p.id LIMIT $9 OFFSET $10")))
  .bind(s).bind(f.audit_status).bind(f.visibility).bind(f.is_top).bind(f.search.unwrap_or_default()).bind(f.tag).bind(f.created_from).bind(f.created_to).bind(limit).bind(offset).bind(f.created_via).bind(f.author_kind).bind(f.seed_batch_id).bind(f.display_from).bind(f.display_to).fetch_all(&mut *tx).await?;
        let can_recommend = super::post_recommendation::can_recommend(&mut tx, a, s).await?;
        let items = rows.into_iter().map(decode).collect::<Result<_>>()?;
        tx.commit().await?;
        Ok(PostManagementPage {
            items,
            order_revision,
            can_recommend,
        })
    }
    pub async fn management_detail(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> Result<PostManagementView> {
        let mut tx = read_transaction(&self.0).await?;
        guard_read(&mut tx, a, s, false).await?;
        let item = detail(&mut tx, s, id).await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn management_write(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        v: PostInput,
    ) -> Result<PostManagementView> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            s,
            "content.post.edit",
        )
        .await?;
        guard(&mut tx, a, s, id.is_none()).await?;
        let row = if let Some(id) = id {
            require(v.revision.is_some_and(|v| v > 0), "版本号无效")?;
            post_content::update(&mut tx, a, s, id, v).await?
        } else {
            require(v.revision.is_none(), "新增不接受版本号")?;
            post_content::create(&mut tx, a, s, v).await?
        };
        let item = detail(&mut tx, s, crate::business::uuid(&row, "id")?).await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn management_pin(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: PinPostInput,
    ) -> Result<PostManagementView> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            s,
            "content.post.pin",
        )
        .await?;
        guard(&mut tx, a, s, false).await?;
        change(&mut tx, a, (s, id), v.revision, None, Some(v.is_top), "").await?;
        let item = detail(&mut tx, s, id).await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn management_status(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: SetPostStatusInput,
    ) -> Result<PostManagementView> {
        let reason = text(
            &v.reason,
            if matches!(v.visibility, PostVisibility::Offline) {
                1
            } else {
                0
            },
            2000,
        )?;
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            s,
            "content.post.visibility",
        )
        .await?;
        guard(&mut tx, a, s, false).await?;
        change(
            &mut tx,
            a,
            (s, id),
            v.revision,
            Some(v.visibility.as_str()),
            None,
            &reason,
        )
        .await?;
        let item = detail(&mut tx, s, id).await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn management_author_only(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: SetAdminAuthorOnlyInput,
    ) -> Result<PostManagementView> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            actor,
            school,
            "content.post.visibility",
        )
        .await?;
        guard(&mut tx, actor, school, false).await?;
        let admin: bool = sqlx::query_scalar(
            "SELECT platform_admin OR EXISTS(SELECT 1 FROM school_memberships WHERE account_id=$1 AND school_id=$2 AND role='admin') FROM accounts WHERE id=$1",
        ).bind(actor.id).bind(school).fetch_one(&mut *tx).await?;
        if !admin {
            return Err(Error::Forbidden);
        }
        let (restricted, revision): (bool, i64) = sqlx::query_as(
            "SELECT admin_author_only,revision FROM posts WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' FOR UPDATE",
        ).bind(school).bind(id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if restricted != input.admin_author_only {
            if revision != input.revision {
                return Err(Error::Conflict);
            }
            sqlx::query("UPDATE posts SET admin_author_only=$3,revision=revision+1,updated_at=now() WHERE school_id=$1 AND id=$2")
                .bind(school).bind(id).bind(input.admin_author_only).execute(&mut *tx).await?;
            crate::audit::south::adapter::postgres::record(
                &mut tx, actor, school, "post.author_only", id,
                json!({"admin_author_only":input.admin_author_only,"previous_revision":revision,"revision":revision+1}),
            ).await?;
        }
        let item = detail(&mut tx, school, id).await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn management_delete(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        revision: i64,
    ) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            s,
            "content.post.delete",
        )
        .await?;
        guard(&mut tx, a, s, false).await?;
        change(
            &mut tx,
            a,
            (s, id),
            revision,
            Some("deleted"),
            Some(false),
            "",
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

impl crate::community::south::port::PostManagementStore for Repository {
    async fn management_list(
        &self,
        a: &Actor,
        s: Uuid,
        f: PostManagementFilters,
    ) -> Result<PostManagementPage> {
        Repository::management_list(self, a, s, f).await
    }
    async fn management_detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<PostManagementView> {
        Repository::management_detail(self, a, s, id).await
    }
    async fn management_write(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        v: PostInput,
    ) -> Result<PostManagementView> {
        Repository::management_write(self, a, s, id, v).await
    }
    async fn management_pin(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: PinPostInput,
    ) -> Result<PostManagementView> {
        Repository::management_pin(self, a, s, id, v).await
    }
    async fn management_status(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: SetPostStatusInput,
    ) -> Result<PostManagementView> {
        Repository::management_status(self, a, s, id, v).await
    }
    async fn management_author_only(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        input: SetAdminAuthorOnlyInput,
    ) -> Result<PostManagementView> {
        Repository::management_author_only(self, actor, school, id, input).await
    }
    async fn management_delete(&self, a: &Actor, s: Uuid, id: Uuid, revision: i64) -> Result<()> {
        Repository::management_delete(self, a, s, id, revision).await
    }
    async fn management_reorder(&self, a: &Actor, s: Uuid, v: ReorderPostsInput) -> Result<i64> {
        Repository::management_reorder(self, a, s, v).await
    }
}
