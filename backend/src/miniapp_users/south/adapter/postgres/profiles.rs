use super::*;

pub(super) const VIEW: &str = "SELECT u.account_id AS id,a.lifecycle_state,CASE WHEN u.avatar_asset_id IS NOT NULL THEN '/api/v1/miniapp/avatar-assets/'||u.avatar_asset_id WHEN a.lifecycle_state='active' AND u.default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/'||u.default_avatar_key ELSE NULL END AS avatar_url,u.avatar_asset_id,u.nickname,a.account_kind,u.mobile,coalesce((SELECT status FROM miniapp_phone_bindings WHERE account_id=u.account_id),'unverified') AS phone_status,a.bound_school_id AS school_id,s.name AS school_name,(SELECT count(*) FROM posts p WHERE p.author_id=u.account_id AND p.school_id=a.bound_school_id AND p.visibility<>'deleted') AS post_count,u.created_at,linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp()) AS status,CASE WHEN u.ban_expires_at>statement_timestamp() THEN u.ban_id END AS ban_id,CASE WHEN u.ban_expires_at>statement_timestamp() THEN u.ban_expires_at END AS ban_expires_at,u.revision FROM miniapp_users u JOIN accounts a ON a.id=u.account_id LEFT JOIN schools s ON s.id=a.bound_school_id";
pub(super) fn decode(v: Value) -> Result<UserView> {
    serde_json::from_value(v).map_err(|_| Error::Unavailable)
}

impl ProfileStore for Repository {
    async fn profile(&self, actor: &Actor, input: ProfileInput) -> Result<UserView> {
        Repository::profile(self, actor, input).await
    }
    async fn own(&self, id: Uuid) -> Result<UserView> {
        let v = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT to_jsonb(v) FROM ({VIEW} WHERE u.account_id=$1) v"
        )))
        .bind(id)
        .fetch_optional(&self.0)
        .await?
        .ok_or(Error::NotFound)?;
        decode(v)
    }
}

impl Repository {
    pub async fn profile(&self, a: &Actor, v: ProfileInput) -> Result<UserView> {
        require(!a.is_admin_browser(), "请使用小程序身份")?;
        let nickname = text(&v.nickname, 1, 100)?;
        require(
            v.default_avatar_key.is_none() || v.avatar_asset_id.is_none(),
            "请只选择一种头像",
        )?;
        if let Some(key) = &v.default_avatar_key {
            crate::media::default_avatars::bytes(key)
                .map_err(|_| Error::Invalid("系统头像无效".into()))?;
        }
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        let (school, status, revision) = lock_user(&mut tx, a.id).await?;
        if status != "normal" {
            return Err(Error::MiniappBanned);
        }
        guard_session(&mut tx, a).await?;
        if revision != v.revision {
            return Err(Error::Conflict);
        }
        if let Some(asset) = v.avatar_asset_id {
            let exists = sqlx::query_scalar::<_, Uuid>(
                "SELECT id FROM miniapp_avatar_assets WHERE id=$1 AND owner_id=$2 FOR KEY SHARE",
            )
            .bind(asset)
            .bind(a.id)
            .fetch_optional(&mut *tx)
            .await?
            .is_some();
            require(exists, "头像不属于当前用户")?;
        }
        sqlx::query("UPDATE miniapp_users SET nickname=$2,avatar_asset_id=$3,default_avatar_key=coalesce($4,default_avatar_key),revision=revision+1,updated_at=now() WHERE account_id=$1").bind(a.id).bind(nickname).bind(v.avatar_asset_id).bind(v.default_avatar_key).execute(&mut *tx).await?;
        audit(&mut tx, a, school, a.id, "miniapp_user.profile", json!({})).await?;
        let value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT to_jsonb(v) FROM ({VIEW} WHERE u.account_id=$1) v"
        )))
        .bind(a.id)
        .fetch_one(&mut *tx)
        .await?;
        let result = decode(value)?;
        tx.commit().await?;
        Ok(result)
    }
}
