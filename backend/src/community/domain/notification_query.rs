use crate::business::{Error, Result};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NotificationKind {
    Comment,
    Like,
    Follow,
    Moderation,
}

impl NotificationKind {
    pub fn parse(value: Option<&str>) -> Result<Option<Self>> {
        match value {
            None => Ok(None),
            Some("comment") => Ok(Some(Self::Comment)),
            Some("like") => Ok(Some(Self::Like)),
            Some("follow") => Ok(Some(Self::Follow)),
            Some("moderation") => Ok(Some(Self::Moderation)),
            Some(_) => Err(Error::Invalid("消息分类无效".into())),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Comment => "comment",
            Self::Like => "like",
            Self::Follow => "follow",
            Self::Moderation => "moderation",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_query_accepts_only_explicit_supported_kinds() {
        assert_eq!(NotificationKind::parse(None).unwrap(), None);
        for value in ["comment", "like", "follow", "moderation"] {
            assert_eq!(
                NotificationKind::parse(Some(value))
                    .unwrap()
                    .unwrap()
                    .as_str(),
                value
            );
        }
        for value in ["", " ", "Comment", "like ", "all", "collect", "unknown"] {
            assert!(matches!(
                NotificationKind::parse(Some(value)),
                Err(Error::Invalid(_))
            ));
        }
    }
}
