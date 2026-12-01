use super::*;

impl crate::community::south::port::PostQueries for Repository {
    async fn hot_posts(
        &self,
        school: Uuid,
        query: crate::community::domain::hot_posts::HotPostsQuery,
        policy: crate::community::domain::hot_posts::HotPostPolicy,
    ) -> Result<crate::community::domain::hot_posts::HotPostsResult> {
        Repository::hot_posts(self, school, query, policy).await
    }
    async fn posts(&self, a: &Actor, s: Uuid, p: Page) -> Result<Vec<Value>> {
        Repository::posts(self, a, s, p).await
    }
    async fn detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<Value> {
        Repository::detail(self, a, s, id).await
    }
}

impl Repository {
    pub async fn posts(&self, a: &Actor, s: Uuid, p: Page) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let (l, o) = p.fetch_bounds()?;
        let search = post_search::literal_pattern(p.search.as_deref().unwrap_or_default());
        let rows: Vec<Value> = sqlx::query_scalar("SELECT linjian_public_post(p)||jsonb_build_object('author_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name),'like_count',(SELECT count(*) FROM post_reactions WHERE post_id=p.id AND kind='like'),'collect_count',(SELECT count(*) FROM post_reactions WHERE post_id=p.id AND kind='collect'),'comment_count',(SELECT count(*) FROM comments WHERE post_id=p.id AND audit_status='approved' AND visibility='visible' AND NOT deleted)) FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.school_id=$1 AND p.visibility<>'deleted' AND ($2 OR (p.audit_status='approved' AND p.visibility='visible') OR p.author_id=$3) AND ($4::text IS NULL OR p.audit_status=$4) AND (NOT $5 OR p.author_id=$3) AND ($6='%%' OR (a.lifecycle_state='active' AND (p.title ILIKE $6 ESCAPE '!' OR p.content ILIKE $6 ESCAPE '!'))) AND ($10::text IS NULL OR $10='' OR (a.lifecycle_state='active' AND p.tags ? $10)) AND ($9::text IS NULL OR ($9='collect' AND EXISTS(SELECT 1 FROM post_reactions r WHERE r.post_id=p.id AND r.account_id=$3 AND r.kind='collect')) OR ($9='following' AND EXISTS(SELECT 1 FROM follows f WHERE f.school_id=p.school_id AND f.follower_id=$3 AND f.target_id=p.author_id))) ORDER BY p.is_top DESC,p.sort_order DESC,p.display_published_at DESC,p.id LIMIT $7 OFFSET $8").bind(s).bind(a.has_permission(s,"content.post.read")).bind(a.id).bind(p.status).bind(p.mine.unwrap_or(false)).bind(search).bind(l).bind(o).bind(p.kind).bind(p.tag).fetch_all(&self.0).await?;
        rows.into_iter()
            .map(crate::community::domain::public_post::project)
            .collect()
    }
    pub async fn detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<Value> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let v:Value=sqlx::query_scalar("UPDATE posts SET browse=browse+1 WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' AND ($3 OR author_id=$4 OR (audit_status='approved' AND visibility='visible')) RETURNING linjian_public_post(posts)||jsonb_build_object('author_name',(SELECT coalesce((SELECT nickname FROM miniapp_users WHERE account_id=accounts.id),display_name) FROM accounts WHERE id=posts.author_id),'like_count',(SELECT count(*) FROM post_reactions WHERE post_id=posts.id AND kind='like'),'comment_count',(SELECT count(*) FROM comments WHERE post_id=posts.id AND audit_status='approved' AND visibility='visible' AND NOT deleted))").bind(s).bind(id).bind(a.has_permission(s,"content.post.read")).bind(a.id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        crate::community::domain::public_post::project(v)
    }
}
