use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, serde::Serialize)]
pub struct CommentLikeState {
    pub id: Uuid,
    pub school_id: Uuid,
    pub post_id: Uuid,
    pub liked: bool,
    pub like_count: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CommentInput {
    pub content: String,
    pub parent_id: Option<Uuid>,
}

#[derive(Debug, Clone, serde::Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetCommentVisibility {
    pub revision: i64,
    pub visibility: CommentVisibility,
    pub reason: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeleteComment {
    pub revision: i64,
    pub reason: Option<String>,
}
#[derive(Debug, Clone, Copy, serde::Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommentVisibility {
    Visible,
    Hidden,
}
impl CommentVisibility {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Visible => "visible",
            Self::Hidden => "hidden",
        }
    }
}
