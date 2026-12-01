use crate::business::Actor;
use crate::business::Result;
use crate::community::domain::post_import::CommitPostImport;
use crate::community::domain::post_import::ImportRow;
use crate::community::domain::post_import::ImportRowError;
use crate::community::domain::post_import::PostImportPreview;
use uuid::Uuid;

pub trait PostImportStore: Clone + Send + Sync + 'static {
    fn parse_import(
        &self,
        name: String,
        bytes: Vec<u8>,
        school: Uuid,
    ) -> impl std::future::Future<Output = Result<(Vec<ImportRow>, Vec<ImportRowError>)>> + Send;
    fn check_post_import_access(
        &self,
        a: &Actor,
        s: Uuid,
    ) -> impl std::future::Future<Output = Result<()>> + Send;
    fn import_preview(
        &self,
        a: &Actor,
        s: Uuid,
        file_digest: String,
        rows: Vec<ImportRow>,
        errors: Vec<ImportRowError>,
    ) -> impl std::future::Future<Output = Result<PostImportPreview>> + Send;
    fn import_detail(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
    ) -> impl std::future::Future<Output = Result<PostImportPreview>> + Send;
    fn import_commit(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: CommitPostImport,
    ) -> impl std::future::Future<Output = Result<PostImportPreview>> + Send;
}
