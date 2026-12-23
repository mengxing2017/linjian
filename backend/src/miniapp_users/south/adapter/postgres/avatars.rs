use super::*;

impl Repository {
    pub async fn upload(
        &self,
        a: &Actor,
        bytes: Vec<u8>,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Uuid> {
        let value = crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
            .upload(a, None, "avatar", bytes, Uuid::new_v4())
            .await?;
        crate::business::uuid(&value, "id")
    }

    pub async fn avatar(
        &self,
        a: &Actor,
        id: Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<(String, Vec<u8>)> {
        let row=sqlx::query("SELECT x.id FROM miniapp_avatar_assets x JOIN accounts owner ON owner.id=x.owner_id WHERE x.id=$1 AND (x.owner_id=$2 OR ($3 AND EXISTS(SELECT 1 FROM miniapp_users u WHERE u.account_id=owner.id AND u.avatar_asset_id=x.id) AND ($4 OR owner.bound_school_id=ANY($5))))")
  .bind(id).bind(a.id).bind(a.is_admin_browser()).bind(a.platform_admin).bind(a.grants.iter().filter(|g|a.has_permission(g.school_id,"school.user.read")).map(|g|g.school_id).collect::<Vec<_>>()).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        crate::media::south::adapter::postgres::Repository(self.0.clone(), files)
            .read(row.get("id"))
            .await
    }
}

impl crate::miniapp_users::south::port::AvatarStore for Repository {
    type Files = crate::media::south::adapter::filesystem::Files;
    async fn upload(&self, actor: &Actor, bytes: Vec<u8>, files: Self::Files) -> Result<Uuid> {
        Self::upload(self, actor, bytes, files).await
    }
    async fn avatar(
        &self,
        actor: &Actor,
        asset: Uuid,
        files: Self::Files,
    ) -> Result<(String, Vec<u8>)> {
        Self::avatar(self, actor, asset, files).await
    }
}
