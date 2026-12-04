use super::*;

impl crate::community::south::port::PostQueries for Repository {
    async fn hot_posts(
        &self,
        actor: &Actor,
        school: Uuid,
        query: crate::community::domain::hot_posts::HotPostsQuery,
        policy: crate::community::domain::hot_posts::HotPostPolicy,
    ) -> Result<crate::community::domain::hot_posts::HotPostsResult> {
        Repository::hot_posts(self, actor, school, query, policy).await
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
        let (active_member, phone_verified): (bool, bool) = sqlx::query_as(
            "SELECT ($3 OR EXISTS(SELECT 1 FROM miniapp_users u JOIN accounts a ON a.id=u.account_id JOIN school_memberships m ON m.account_id=a.id JOIN sessions se ON se.account_id=a.id WHERE a.id=$2 AND a.active AND u.status='normal' AND m.school_id=$1 AND m.role<>'revoked' AND se.token_hash=$4 AND se.kind='miniapp' AND linjian_session_valid(se))), ($3 OR EXISTS(SELECT 1 FROM miniapp_phone_bindings WHERE account_id=$2 AND status='verified'))",
        ).bind(s).bind(a.id).bind(a.is_admin_browser()).bind(&a.session_hash).fetch_one(&self.0).await?;
        let rows: Vec<Value> = sqlx::query_scalar("SELECT linjian_public_post(p)||jsonb_build_object('author_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name),'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND kind='like'),'collect_count',(SELECT count(*) FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND kind='collect'),'comment_count',(SELECT count(*) FROM comments WHERE school_id=p.school_id AND post_id=p.id AND audit_status='approved' AND visibility='visible' AND NOT deleted)) FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.school_id=$1 AND p.visibility<>'deleted' AND NOT linjian_post_disliked(p.school_id,p.id,$3) AND (($5 AND p.author_id=$3) OR (NOT $5 AND linjian_post_public(p))) AND ($2::boolean IS NOT NULL) AND ($4::text IS NULL OR p.audit_status=$4) AND (NOT $5 OR p.author_id=$3) AND ($6='%%' OR (a.lifecycle_state='active' AND (p.title ILIKE $6 ESCAPE '!' OR p.content ILIKE $6 ESCAPE '!'))) AND ($10::text IS NULL OR $10='' OR (a.lifecycle_state='active' AND p.tags ? $10)) AND ($9::text IS NULL OR ($9='collect' AND EXISTS(SELECT 1 FROM post_reactions r WHERE r.post_id=p.id AND r.account_id=$3 AND r.kind='collect')) OR ($9='following' AND EXISTS(SELECT 1 FROM follows f WHERE f.school_id=p.school_id AND f.follower_id=$3 AND f.target_id=p.author_id))) ORDER BY p.is_top DESC,p.sort_order DESC,p.display_published_at DESC,p.id LIMIT $7 OFFSET $8").bind(s).bind(a.has_permission(s,"content.post.read")).bind(a.id).bind(p.status).bind(p.mine.unwrap_or(false)).bind(search).bind(l).bind(o).bind(p.kind).bind(p.tag).fetch_all(&self.0).await?;
        let ids: Vec<Uuid> = rows
            .iter()
            .map(|row| {
                row["id"]
                    .as_str()
                    .and_then(|id| id.parse().ok())
                    .ok_or(Error::Unavailable)
            })
            .collect::<Result<_>>()?;
        let liked: Vec<Uuid> = sqlx::query_scalar("SELECT post_id FROM post_reactions WHERE school_id=$1 AND account_id=$2 AND kind='like' AND post_id=ANY($3)")
            .bind(s).bind(a.id).bind(&ids).fetch_all(&self.0).await?;
        let liked: std::collections::HashSet<Uuid> = liked.into_iter().collect();
        rows.into_iter()
            .zip(ids)
            .map(|(mut row, id)| {
                let allowed = row["audience"] == "public"
                    && crate::community::domain::interaction::interactions_allowed(
                        active_member,
                        row["audit_status"].as_str().ok_or(Error::Unavailable)?,
                        row["visibility"].as_str().ok_or(Error::Unavailable)?,
                    );
                row["liked"] = liked.contains(&id).into();
                row["can_interact"] = allowed.into();
                row["can_share"] = allowed.into();
                row["phone_verification_required"] = (!phone_verified).into();
                crate::community::domain::public_post::project(row)
            })
            .collect()
    }
    pub async fn detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<Value> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let v:Value=sqlx::query_scalar("SELECT linjian_public_post(posts)||jsonb_build_object('author_name',(SELECT coalesce((SELECT nickname FROM miniapp_users WHERE account_id=accounts.id),display_name) FROM accounts WHERE id=posts.author_id),'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=posts.school_id AND post_id=posts.id AND kind='like'),'comment_count',(SELECT count(*) FROM comments WHERE school_id=posts.school_id AND post_id=posts.id AND audit_status='approved' AND visibility='visible' AND NOT deleted)) FROM posts WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' AND ($3 OR author_id=$4 OR (audience='public' AND audit_status='approved' AND visibility='visible'))").bind(s).bind(id).bind(a.has_permission(s,"content.post.read")).bind(a.id).fetch_optional(&self.0).await?.ok_or(Error::NotFound)?;
        if self.post_disliked(a, s, id).await? {
            return Ok(crate::community::domain::content_preference::hidden(
                s,
                crate::community::domain::content_preference::ContentTarget::Post,
                id,
            ));
        }
        let mut v = crate::community::domain::public_post::project(v)?;
        // Reading content must not queue behind a moderation/edit transaction.
        // View statistics are best effort; no background task or retry is spawned.
        let counted = tokio::time::timeout(std::time::Duration::from_millis(250), async {
            let mut tx = self.0.begin().await?;
            sqlx::query("SET LOCAL lock_timeout='100ms'")
                .execute(&mut *tx)
                .await?;
            sqlx::query("SET LOCAL statement_timeout='150ms'")
                .execute(&mut *tx)
                .await?;
            let browse: Option<i64> = sqlx::query_scalar("WITH candidate AS (SELECT id FROM posts WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' AND ($3 OR author_id=$4 OR (audience='public' AND audit_status='approved' AND visibility='visible')) FOR UPDATE SKIP LOCKED) UPDATE posts SET browse=browse+1 WHERE id IN (SELECT id FROM candidate) RETURNING browse")
                .bind(s).bind(id).bind(a.has_permission(s,"content.post.read")).bind(a.id).fetch_optional(&mut *tx).await?;
            tx.commit().await?;
            Ok::<_, Error>(browse)
        })
        .await;
        if let Ok(Ok(Some(browse))) = counted {
            v["browse"] = json!(browse);
        }
        Ok(v)
    }
}
