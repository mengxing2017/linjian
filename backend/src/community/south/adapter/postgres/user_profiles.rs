use super::*;
use crate::community::{
    domain::user_profile::{LikesVisibility, ProfileList, SetProfilePreferences, UserProfile},
    south::port::{UserAvatarStore, UserProfileStore},
};
use sqlx::{Postgres, Transaction};

async fn context(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
    user: Uuid,
) -> Result<Value> {
    let value: Option<Value> = sqlx::query_scalar(include_str!("user_profile_identity.sql"))
        .bind(school)
        .bind(user)
        .bind(actor.id)
        .bind(&actor.session_hash)
        .fetch_optional(&mut **tx)
        .await?;
    value.ok_or(Error::NotFound)
}

async fn snapshot(pool: &PgPool) -> Result<Transaction<'_, Postgres>> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout = '1500ms'")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

impl UserProfileStore for Repository {
    async fn user_profile(&self, actor: &Actor, school: Uuid, user: Uuid) -> Result<UserProfile> {
        let mut tx = snapshot(&self.0).await?;
        let mut value = context(&mut tx, actor, school, user).await?;
        value["stats"] = sqlx::query_scalar::<_, Value>(include_str!("user_profile_stats.sql"))
            .bind(school)
            .bind(user)
            .bind(actor.id)
            .fetch_one(&mut *tx)
            .await?;
        let profile = serde_json::from_value(value).map_err(|_| Error::Unavailable)?;
        tx.commit().await?;
        Ok(profile)
    }

    async fn user_profile_list(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        kind: ProfileList,
        page: Page,
    ) -> Result<Vec<Value>> {
        let mut tx = snapshot(&self.0).await?;
        let identity = context(&mut tx, actor, school, user).await?;
        if matches!(kind, ProfileList::Likes) && identity["viewer"]["can_view_likes"] != true {
            return Err(Error::ProfileLikesPrivate);
        }
        let (limit, offset) = page.fetch_bounds()?;
        let rows: Vec<Value> = match kind {
            ProfileList::Posts | ProfileList::Likes => {
                let rows: Vec<Value> = sqlx::query_scalar(include_str!("user_profile_posts.sql"))
                    .bind(school)
                    .bind(user)
                    .bind(actor.id)
                    .bind(matches!(kind, ProfileList::Likes))
                    .bind(limit)
                    .bind(offset)
                    .bind(identity["write_allowed"].as_bool().unwrap_or(false))
                    .fetch_all(&mut *tx)
                    .await?;
                rows.into_iter()
                    .map(|row| {
                        crate::community::domain::public_post::summary(
                            crate::community::domain::public_post::project(row)?,
                        )
                    })
                    .collect::<Result<_>>()?
            }
            ProfileList::Comments => {
                let rows: Vec<Value> =
                    sqlx::query_scalar(include_str!("user_profile_comments.sql"))
                        .bind(school)
                        .bind(user)
                        .bind(actor.id)
                        .bind(limit)
                        .bind(offset)
                        .bind(identity["write_allowed"].as_bool().unwrap_or(false))
                        .fetch_all(&mut *tx)
                        .await?;
                rows.into_iter()
                    .map(|mut row| {
                        if row["state"] == "personally_hidden" {
                            return crate::community::domain::content_preference::folded(row);
                        }
                        let title = row["post"]["title"].as_str().unwrap_or_default();
                        row["post"]["title"] =
                            crate::community::domain::comment_projection::excerpt(title).into();
                        let excerpt = row["post"]["excerpt"].as_str().unwrap_or_default();
                        row["post"]["excerpt"] =
                            crate::community::domain::comment_projection::excerpt(excerpt).into();
                        row
                    })
                    .collect()
            }
            ProfileList::Following | ProfileList::Followers => {
                sqlx::query_scalar(include_str!("user_profile_relations.sql"))
                    .bind(school)
                    .bind(user)
                    .bind(actor.id)
                    .bind(matches!(kind, ProfileList::Followers))
                    .bind(limit)
                    .bind(offset)
                    .bind(page.search.unwrap_or_default())
                    .bind(identity["write_allowed"].as_bool().unwrap_or(false))
                    .fetch_all(&mut *tx)
                    .await?
            }
        };
        tx.commit().await?;
        Ok(rows)
    }

    async fn set_profile_preferences(
        &self,
        actor: &Actor,
        school: Uuid,
        input: SetProfilePreferences,
    ) -> Result<UserProfile> {
        let mut tx = self.0.begin().await?;
        if input.likes_visibility == LikesVisibility::Private {
            crate::miniapp_users::south::adapter::postgres::guard_privacy_write(
                &mut tx, actor, school,
            )
            .await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, school)
                .await?;
        }
        let visibility = match input.likes_visibility {
            LikesVisibility::Private => "private",
            LikesVisibility::Public => "public",
        };
        let changed = if input.revision == 0 {
            sqlx::query("INSERT INTO community_profile_preferences(school_id,account_id,likes_visibility) VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
                .bind(school).bind(actor.id).bind(visibility).execute(&mut *tx).await?.rows_affected()
        } else {
            sqlx::query("UPDATE community_profile_preferences SET likes_visibility=$3,revision=revision+1,updated_at=now() WHERE school_id=$1 AND account_id=$2 AND revision=$4")
                .bind(school).bind(actor.id).bind(visibility).bind(input.revision).execute(&mut *tx).await?.rows_affected()
        };
        if changed != 1 {
            return Err(Error::Conflict);
        }
        tx.commit().await?;
        self.user_profile(actor, school, actor.id).await
    }
}

impl super::AuthorAvatarRepository {
    async fn profile_avatar_current(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        version: &str,
    ) -> Result<(Option<Uuid>, Option<String>)> {
        let mut tx = snapshot(&self.0).await?;
        let identity = context(&mut tx, actor, school, user).await?;
        if identity["avatar_version"].as_str() != Some(version) {
            return Err(Error::NotFound);
        }
        let current = sqlx::query_as("SELECT u.avatar_asset_id,u.default_avatar_key FROM miniapp_users u WHERE u.account_id=$1 AND (u.avatar_asset_id IS NULL OR EXISTS(SELECT 1 FROM miniapp_avatar_assets x JOIN file_assets f ON f.id=x.id WHERE x.id=u.avatar_asset_id AND x.owner_id=u.account_id AND f.owner_id=u.account_id AND f.purpose='avatar' AND f.state='ready'))")
            .bind(user).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        tx.commit().await?;
        Ok(current)
    }
}

impl UserAvatarStore for super::AuthorAvatarRepository {
    async fn user_avatar(
        &self,
        actor: &Actor,
        school: Uuid,
        user: Uuid,
        version: &str,
    ) -> Result<(String, Vec<u8>)> {
        let current = self
            .profile_avatar_current(actor, school, user, version)
            .await?;
        let image = if let Some(asset) = current.0 {
            crate::media::south::adapter::postgres::Repository(self.0.clone(), self.1.clone())
                .read(asset)
                .await?
        } else if let Some(key) = &current.1 {
            (
                "image/png".into(),
                crate::media::default_avatars::bytes(key)?.to_vec(),
            )
        } else {
            return Err(Error::NotFound);
        };
        if current
            != self
                .profile_avatar_current(actor, school, user, version)
                .await?
        {
            return Err(Error::NotFound);
        }
        Ok(image)
    }
}
