use super::*;

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct CatalogQuery {
    #[serde(rename = "page[number]")]
    pub number: Option<i64>,
    #[serde(rename = "page[size]")]
    pub size: Option<i64>,
    pub search: Option<String>,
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
