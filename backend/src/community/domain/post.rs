use super::post_text;
use crate::business::{Result, require, text};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PostAudience {
    #[default]
    Public,
    AuthorOnly,
}
impl PostAudience {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Public => "public",
            Self::AuthorOnly => "author_only",
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SetPostAudience {
    pub id: Uuid,
    pub audience: PostAudience,
    pub revision: i64,
}

#[derive(Debug, Clone, serde::Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PostInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audience: Option<PostAudience>,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub image_asset_ids: Vec<Uuid>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub candidate_tag_ids: Vec<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision: Option<i64>,
}
impl PostInput {
    pub fn normalized(mut self) -> Result<Self> {
        self.title = post_text::normalize_title(&self.title)?;
        self.content = post_text::normalize_content(&self.content)?;
        Ok(self)
    }

    pub fn validate(&self, _school: Uuid) -> Result<()> {
        post_text::normalize_title(&self.title)?;
        post_text::normalize_content(&self.content)?;
        require(
            self.image_asset_ids.len() <= 9
                && self.tags.len() <= 10
                && self.candidate_tag_ids.len() <= 10,
            "图片或标签过多",
        )?;
        let unique: std::collections::HashSet<_> = self.image_asset_ids.iter().collect();
        require(unique.len() == self.image_asset_ids.len(), "图片不能重复")?;
        for tag in &self.tags {
            text(tag, 1, 50)?;
        }
        Ok(())
    }
}
#[cfg(test)]
mod post_image_selection_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn post_commands_accept_only_unique_asset_ids() {
        let asset = Uuid::new_v4();
        let input: PostInput =
            serde_json::from_value(json!({"title":"","content":"正文","image_asset_ids":[asset]}))
                .unwrap();
        assert!(input.validate(Uuid::new_v4()).is_ok());
        let repeated: PostInput = serde_json::from_value(
            json!({"title":"","content":"正文","image_asset_ids":[asset,asset]}),
        )
        .unwrap();
        assert!(repeated.validate(Uuid::new_v4()).is_err());
        assert!(
            serde_json::from_value::<PostInput>(json!({"title":"","content":"正文","images":[]}))
                .is_err()
        );
        assert!(serde_json::from_value::<PostInput>(json!({"title":"","content":"正文","image_asset_ids":["https://external.test/photo.png"]})).is_err());
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreatePostInput {
    #[serde(default)]
    pub audience: Option<PostAudience>,
    #[serde(default)]
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub image_asset_ids: Vec<Uuid>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub candidate_tag_ids: Vec<Uuid>,
}
impl From<CreatePostInput> for PostInput {
    fn from(input: CreatePostInput) -> Self {
        Self {
            audience: input.audience,
            title: input.title,
            content: input.content,
            image_asset_ids: input.image_asset_ids,
            tags: input.tags,
            candidate_tag_ids: input.candidate_tag_ids,
            revision: None,
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UpdatePostInput {
    #[serde(default)]
    pub audience: Option<PostAudience>,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub image_asset_ids: Vec<Uuid>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub candidate_tag_ids: Vec<Uuid>,
    pub revision: i64,
}
impl TryFrom<UpdatePostInput> for PostInput {
    type Error = crate::business::Error;
    fn try_from(input: UpdatePostInput) -> Result<Self> {
        require(input.revision > 0, "版本号无效")?;
        Ok(Self {
            audience: input.audience,
            title: input.title,
            content: input.content,
            image_asset_ids: input.image_asset_ids,
            tags: input.tags,
            candidate_tag_ids: input.candidate_tag_ids,
            revision: Some(input.revision),
        })
    }
}
#[cfg(test)]
mod post_input_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn create_defaults_title_but_complete_updates_require_title_and_revision() {
        let create: CreatePostInput = serde_json::from_value(json!({"content":"正文"})).unwrap();
        let input: PostInput = create.into();
        assert_eq!(input.normalized().unwrap().title, "");
        for value in [
            json!({"content":"正文","revision":1}),
            json!({"title":"","content":"正文"}),
            json!({"title":null,"content":"正文","revision":1}),
        ] {
            assert!(serde_json::from_value::<UpdatePostInput>(value).is_err());
        }
        assert!(
            serde_json::from_value::<CreatePostInput>(json!({"title":null,"content":"正文"}))
                .is_err()
        );
        assert!(
            serde_json::from_value::<CreatePostInput>(json!({"content":"正文","revision":1}))
                .is_err()
        );
        let update: UpdatePostInput =
            serde_json::from_value(json!({"title":"","content":"正文","revision":1})).unwrap();
        assert!(PostInput::try_from(update).is_ok());
        let update: UpdatePostInput =
            serde_json::from_value(json!({"title":"","content":"正文","revision":0})).unwrap();
        assert!(PostInput::try_from(update).is_err());
    }
}
