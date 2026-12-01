use crate::business::{Result, require};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ResourceAction {
    None {},
    InternalPage {
        page: String,
        #[serde(default)]
        object_id: Option<Uuid>,
    },
}
impl Default for ResourceAction {
    fn default() -> Self {
        Self::None {}
    }
}
impl ResourceAction {
    pub fn validate(&self) -> Result<()> {
        match self {
            Self::None {} => Ok(()),
            Self::InternalPage { page, object_id } => require(
                matches!(page.as_str(), "feed" | "post")
                    && ((page == "post") == object_id.is_some()),
                "请选择支持的本站页面",
            ),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retired_pages_are_rejected() {
        for page in ["resources", "legal", "/arbitrary"] {
            assert!(
                ResourceAction::InternalPage {
                    page: page.into(),
                    object_id: None
                }
                .validate()
                .is_err()
            );
        }
        assert!(
            ResourceAction::InternalPage {
                page: "feed".into(),
                object_id: None
            }
            .validate()
            .is_ok()
        );
    }
}
