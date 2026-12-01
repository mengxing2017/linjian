use crate::{
    business::{Actor, Error, Result, require},
    schools::south::{adapter::postgres::Repository, port::artwork::Store},
};
use serde_json::Value;
use uuid::Uuid;
#[derive(Clone)]
pub struct Service<R: Store = Repository>(pub R);
impl<R: Store> Service<R> {
    pub async fn prepare_contact_qr(
        &self,
        actor: &Actor,
        asset: Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Value> {
        self.0.prepare_contact_qr(actor, asset, files).await
    }

    pub async fn upload_with_usage(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        bytes: Vec<u8>,
        files: crate::media::south::adapter::filesystem::Files,
        context: &str,
        usage: Option<&str>,
    ) -> Result<Value> {
        if let Some(usage) = usage {
            require(
                usage == "qr_code" || (usage == "customer_contact_qr" && school.is_none()),
                "素材用途无效",
            )?;
            files.validate_qr(bytes.clone()).await?;
        }
        let value = self
            .upload_scoped(actor, school, bytes, files.clone(), context)
            .await?;
        if usage == Some("customer_contact_qr") {
            let id = value["id"]
                .as_str()
                .and_then(|value| value.parse().ok())
                .ok_or(Error::Unavailable)?;
            self.prepare_contact_qr(actor, id, files).await?;
        }
        Ok(value)
    }
    pub async fn upload(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        bytes: Vec<u8>,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Value> {
        self.upload_scoped(actor, school, bytes, files, "operation.banner.create")
            .await
    }
    pub async fn media(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        id: Uuid,
        published: bool,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<(String, Vec<u8>)> {
        self.media_scoped(a, s, id, published, files, "operation.banner.read")
            .await
    }

    pub async fn upload_scoped(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        bytes: Vec<u8>,
        files: crate::media::south::adapter::filesystem::Files,
        context: &str,
    ) -> Result<Value> {
        crate::schools::domain::permissions::artwork_context(context, true)?;
        self.0.upload(actor, school, bytes, context, files).await
    }
    pub async fn list_scoped(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        page: crate::business::Page,
        context: &str,
    ) -> Result<Vec<Value>> {
        self.0.media_list(actor, school, page, context).await
    }
    pub async fn media_scoped(
        &self,
        actor: &Actor,
        school: Option<Uuid>,
        id: Uuid,
        published: bool,
        files: crate::media::south::adapter::filesystem::Files,
        context: &str,
    ) -> Result<(String, Vec<u8>)> {
        self.0
            .media(actor, school, id, published, context, files)
            .await
    }
}
