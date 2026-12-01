use super::*;

impl crate::community::south::port::ContentPolicy for Repository {
    async fn validate_media(&self, s: Uuid, images: &[String]) -> Result<()> {
        Repository::validate_media(self, s, images).await
    }
    async fn check_words(&self, s: Uuid, content: &str) -> Result<()> {
        Repository::check_words(self, s, content).await
    }
}

impl Repository {
    pub async fn validate_media(&self, s: Uuid, images: &[String]) -> Result<()> {
        for path in images {
            let id = path
                .rsplit('/')
                .next()
                .and_then(|x| x.parse::<Uuid>().ok())
                .ok_or_else(|| Error::Invalid("图片地址无效".into()))?;
            let exists: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM file_assets WHERE school_id=$1 AND id=$2 AND purpose='post_image' AND state='ready')",
            )
            .bind(s)
            .bind(id)
            .fetch_one(&self.0)
            .await?;
            require(exists, "图片不存在或属于其他学校")?;
        }
        Ok(())
    }
    pub async fn check_words(&self, s: Uuid, content: &str) -> Result<()> {
        let words: Vec<String> = sqlx::query_scalar(
            "SELECT word FROM blocked_words WHERE (school_id=$1 OR school_id IS NULL) AND active",
        )
        .bind(s)
        .fetch_all(&self.0)
        .await?;
        let normalized = content.to_lowercase();
        require(
            !words.iter().any(|w| normalized.contains(&w.to_lowercase())),
            "内容包含禁止发布的词语",
        )
    }
}
