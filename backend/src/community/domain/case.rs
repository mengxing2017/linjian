use crate::business::{Result, require, text};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CaseState {
    Open,
    Resolved,
    Dismissed,
}
impl CaseState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Resolved => "resolved",
            Self::Dismissed => "dismissed",
        }
    }
}
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CaseKind {
    Report,
    Feedback,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct CaseRecord {
    pub id: Uuid,
    pub school_id: Uuid,
    pub account_id: Uuid,
    pub kind: CaseKind,
    pub post_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason_category: Option<String>,
    pub content: String,
    pub contact: String,
    pub images: Vec<String>,
    pub state: CaseState,
    pub resolution: String,
    pub revision: i64,
    pub created_at: chrono::DateTime<chrono::Utc>,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct CaseManagementView {
    #[serde(flatten)]
    pub record: CaseRecord,
    pub title: String,
    pub post_display_label: Option<String>,
    pub reporter_name: String,
    pub school_name: String,
    pub handled_at: Option<chrono::DateTime<chrono::Utc>>,
    pub handled_by: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_evidence: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub comment_current: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CaseCommentAction {
    Hide,
    Delete,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResolveCaseInput {
    pub revision: i64,
    pub state: CaseState,
    pub resolution: String,
    pub comment_action: Option<CaseCommentAction>,
    pub comment_revision: Option<i64>,
}
impl ResolveCaseInput {
    pub fn validate(&mut self) -> Result<()> {
        require(self.revision > 0, "版本号无效")?;
        require(self.state != CaseState::Open, "处理状态无效")?;
        self.resolution = text(&self.resolution, 1, 2000)?;
        require(
            matches!((self.comment_action, self.comment_revision), (None, None))
                || (self.state == CaseState::Resolved
                    && self.comment_action.is_some()
                    && self.comment_revision.is_some_and(|revision| revision > 0)),
            "联动处置需要已处理结论和有效评论版本",
        )?;
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommentReportReason {
    Spam,
    Harassment,
    Privacy,
    Other,
}

impl CommentReportReason {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Spam => "spam",
            Self::Harassment => "harassment",
            Self::Privacy => "privacy",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CommentReportInput {
    pub reason_category: CommentReportReason,
    #[serde(default)]
    pub description: String,
}

impl CommentReportInput {
    pub fn validate(&mut self) -> Result<()> {
        let minimum = usize::from(matches!(self.reason_category, CommentReportReason::Other));
        self.description = text(&self.description, minimum, 500)?;
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReportKind {
    Report,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReportInput {
    pub kind: ReportKind,
    pub post_id: Uuid,
    pub content: String,
    #[serde(default)]
    pub contact: String,
    #[serde(default)]
    pub images: Vec<String>,
}
impl ReportInput {
    pub fn validate(&mut self) -> Result<()> {
        self.content = text(&self.content, 1, 500)?;
        self.contact = text(&self.contact, 0, 200)?;
        require(self.images.len() <= 9, "最多9张图片")
    }
}
