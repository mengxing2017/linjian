use super::*;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CategoryInput {
    pub revision: i64,
    pub name: String,
    pub active: bool,
    pub sort_order: i32,
}
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct CatalogQuery {
    #[serde(rename = "page[number]")]
    pub number: Option<i64>,
    #[serde(rename = "page[size]")]
    pub size: Option<i64>,
    pub search: Option<String>,
    pub category_id: Option<Uuid>,
    pub at: Option<DateTime<Utc>>,
}
impl CatalogQuery {
    pub fn page(&self) -> Page {
        Page {
            page: self.number,
            page_size: self.size,
            ..Default::default()
        }
    }
}
