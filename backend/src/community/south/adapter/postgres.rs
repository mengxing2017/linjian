use crate::community::domain::case::{CaseManagementView, ReportInput, ResolveCaseInput};
use crate::community::domain::{post_import::*, post_management::*};
mod cases;
mod decisions;
mod hot_posts;
mod interaction;
mod post_content;
mod post_import;
mod post_management;
mod post_order;
mod post_recommendation;
mod post_search;
pub mod post_seed;
mod reviews;
use crate::business::{Actor, Decision, Error, Page, Result, require};
use crate::community::domain::{CommentInput, PostInput};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use uuid::Uuid;
#[derive(Clone)]
pub struct Repository(pub PgPool);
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
    pub async fn posts(&self, a: &Actor, s: Uuid, p: Page) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let (l, o) = p.fetch_bounds()?;
        let search = post_search::literal_pattern(p.search.as_deref().unwrap_or_default());
        let rows: Vec<Value> = sqlx::query_scalar("SELECT linjian_public_post(p)||jsonb_build_object('author_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name),'like_count',(SELECT count(*) FROM post_reactions WHERE post_id=p.id AND kind='like'),'collect_count',(SELECT count(*) FROM post_reactions WHERE post_id=p.id AND kind='collect'),'comment_count',(SELECT count(*) FROM comments WHERE post_id=p.id AND audit_status='approved' AND visibility='visible' AND NOT deleted)) FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.school_id=$1 AND p.visibility<>'deleted' AND ($2 OR (p.audit_status='approved' AND p.visibility='visible') OR p.author_id=$3) AND ($4::text IS NULL OR p.audit_status=$4) AND (NOT $5 OR p.author_id=$3) AND (p.title ILIKE $6 ESCAPE '!' OR p.content ILIKE $6 ESCAPE '!') AND ($10::text IS NULL OR $10='' OR p.tags ? $10) AND ($9::text IS NULL OR ($9='collect' AND EXISTS(SELECT 1 FROM post_reactions r WHERE r.post_id=p.id AND r.account_id=$3 AND r.kind='collect')) OR ($9='following' AND EXISTS(SELECT 1 FROM follows f WHERE f.school_id=p.school_id AND f.follower_id=$3 AND f.target_id=p.author_id))) ORDER BY p.is_top DESC,p.sort_order DESC,p.display_published_at DESC,p.id LIMIT $7 OFFSET $8").bind(s).bind(a.has_permission(s,"content.post.read")).bind(a.id).bind(p.status).bind(p.mine.unwrap_or(false)).bind(search).bind(l).bind(o).bind(p.kind).bind(p.tag).fetch_all(&self.0).await?;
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
    pub async fn create(&self, a: &Actor, s: Uuid, v: PostInput) -> Result<Value> {
        if a.is_admin_browser() {
            a.platform()?;
        }
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if a.has_permission(s, "content.post.edit") {
            post_management::guard(&mut tx, a, s, false).await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        }
        crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a).await?;
        let item = post_content::create(&mut tx, a, s, v).await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn update(&self, a: &Actor, s: Uuid, id: Uuid, v: PostInput) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if a.is_admin_browser() {
            crate::schools::south::adapter::postgres::permissions::authorize(
                &mut tx,
                a,
                s,
                "content.post.edit",
            )
            .await?;
            post_management::guard(&mut tx, a, s, false).await?;
        } else {
            crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        }
        crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a).await?;
        let item = post_content::update(&mut tx, a, s, id, v).await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn delete_post(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        revision: i64,
    ) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, school).await?;
        let current = post_management::locked(&mut tx, school, post, revision).await?;
        if crate::business::uuid(&current, "author_id")? != actor.id {
            return Err(Error::Forbidden);
        }
        post_management::change(
            &mut tx,
            actor,
            (school, post),
            revision,
            Some("deleted"),
            Some(false),
            "",
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn moderate(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: Decision,
        comment: bool,
    ) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            s,
            if comment {
                "content.comment.review"
            } else {
                "content.post.review"
            },
        )
        .await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let current: Value = sqlx::query_scalar(if comment {
            "SELECT to_jsonb(c) FROM comments c WHERE school_id=$1 AND id=$2 AND NOT deleted FOR UPDATE"
        } else {
            "SELECT linjian_post_document(p) FROM posts p WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' FOR UPDATE"
        }).bind(s).bind(id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if current["revision"].as_i64() != Some(v.revision) {
            return Err(Error::Conflict);
        }
        if !comment && !a.is_admin_browser() {
            return Err(Error::Forbidden);
        }
        sqlx::query("SELECT id FROM schools WHERE id=$1 FOR UPDATE")
            .bind(s)
            .fetch_one(&mut *tx)
            .await?;
        let review_digest = crate::community::domain::review::digest(&current);
        if !comment && v.decision == "approved" {
            let expected = review_digest.as_ref().map_err(|_| Error::Conflict)?;
            if v.review_digest.as_deref() != Some(expected.as_str()) {
                return Err(Error::Conflict);
            }
            if current["audit_status"] == "approved" && current["approved_snapshot_id"].is_string()
            {
                tx.commit().await?;
                return Ok(current);
            }
        }
        let mut evidence = current.clone();
        if comment {
            evidence["revision"] = json!(v.revision + 1);
        }
        let review = decisions::record(
            &mut tx,
            &evidence,
            comment,
            Some(a.id),
            &v.decision,
            &v.reason,
            None,
        )
        .await?;
        let snapshot = if !comment && v.decision == "approved" {
            Some(decisions::snapshot(&mut tx, &current, review, Some(a.id), None).await?)
        } else {
            None
        };
        let item: Value = if comment {
            sqlx::query_scalar("UPDATE comments SET audit_status=$3,decision_revision=revision+1,revision=revision+1 WHERE school_id=$1 AND id=$2 AND revision=$4 AND NOT deleted RETURNING to_jsonb(comments)")
                .bind(s).bind(id).bind(&v.decision).bind(v.revision).fetch_one(&mut *tx).await?
        } else {
            sqlx::query_scalar("UPDATE posts SET audit_status=$3,approved_snapshot_id=$5,revision=revision+1,updated_at=now() WHERE school_id=$1 AND id=$2 AND revision=$4 AND visibility<>'deleted' RETURNING linjian_post_document(posts)")
                .bind(s).bind(id).bind(&v.decision).bind(v.revision).bind(snapshot).fetch_one(&mut *tx).await?
        };
        if comment && v.decision == "approved" && current["audit_status"] != "approved" {
            sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) SELECT $1,$2,p.author_id,'comment',$3 FROM posts p WHERE p.id=$4")
                .bind(Uuid::now_v7()).bind(s).bind(id).bind(crate::business::uuid(&current,"post_id")?).execute(&mut *tx).await?;
        }
        let author = crate::business::uuid(&item, "author_id")?;
        sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) VALUES($1,$2,$3,'moderation',$4)").bind(Uuid::now_v7()).bind(s).bind(author).bind(id).execute(&mut *tx).await?;
        crate::audit::record(
            &mut tx,
            a,
            s,
            "moderation.decide",
            id,
            json!({"decision":v.decision,"reason":v.reason,"review_digest":v.review_digest,"content_revision":current["content_revision"]}),
        )
        .await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn react(&self, a: &Actor, s: Uuid, id: Uuid, kind: &str, add: bool) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        if add && kind == "like" {
            crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a)
                .await?;
        }
        let exists:Option<bool>=sqlx::query_scalar("SELECT true FROM posts WHERE school_id=$1 AND id=$2 AND audit_status='approved' AND visibility='visible' FOR SHARE").bind(s).bind(id).fetch_optional(&mut *tx).await?;
        if exists.is_none() {
            return Err(Error::NotFound);
        }
        if add {
            sqlx::query("WITH changed AS (INSERT INTO post_reactions VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING post_id) INSERT INTO notifications(id,school_id,account_id,kind,object_id) SELECT $5,$1,p.author_id,'like',p.id FROM posts p JOIN changed c ON c.post_id=p.id WHERE p.author_id<>$3 AND $4='like'")
                .bind(s)
                .bind(id)
                .bind(a.id)
                .bind(kind)
                .bind(Uuid::now_v7())
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query("DELETE FROM post_reactions WHERE school_id=$1 AND post_id=$2 AND account_id=$3 AND kind=$4").bind(s).bind(id).bind(a.id).bind(kind).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(())
    }
    pub async fn reactions(&self, a: &Actor, s: Uuid) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        Ok(sqlx::query_scalar("SELECT to_jsonb(r)||jsonb_build_object('id',r.school_id::text||':'||r.account_id::text||':'||r.post_id::text||':'||r.kind) FROM post_reactions r JOIN posts p ON p.id=r.post_id WHERE r.school_id=$1 AND r.account_id=$2 AND p.audit_status='approved' AND p.visibility='visible'").bind(s).bind(a.id).fetch_all(&self.0).await?)
    }
    pub async fn comments(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        p: Page,
    ) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let (l, o) = p.fetch_bounds()?;
        let rows: Vec<Value> = sqlx::query_scalar("SELECT to_jsonb(c)||jsonb_build_object('author_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name),'_post',CASE WHEN p.visibility<>'deleted' AND (forum_has_permission($4,$1,'content.post.read') OR (p.visibility='visible' AND p.audit_status='approved')) THEN jsonb_build_object('title',p.title,'content',p.content,'images',linjian_post_image_urls(p.id)) ELSE NULL END)||CASE WHEN $3 THEN forum_decision_details(c.school_id,c.id,'comment',c.decision_revision,c.audit_status) ELSE '{}'::jsonb END FROM comments c JOIN posts p ON p.id=c.post_id JOIN accounts a ON a.id=c.author_id WHERE c.school_id=$1 AND ($2::uuid IS NULL OR c.post_id=$2) AND NOT c.deleted AND ($3 OR (p.visibility='visible' AND p.audit_status='approved' AND c.visibility='visible' AND (c.audit_status='approved' OR c.author_id=$4))) AND ($9::text IS NULL OR $9='' OR c.visibility=$9) AND ($5::text IS NULL OR $5='' OR c.audit_status=$5) AND (c.content ILIKE $8 OR (p.visibility<>'deleted' AND (forum_has_permission($4,$1,'content.post.read') OR (p.visibility='visible' AND p.audit_status='approved')) AND (p.title ILIKE $8 OR p.content ILIKE $8))) ORDER BY c.created_at DESC,c.id DESC LIMIT $6 OFFSET $7").bind(s).bind(id).bind(a.is_admin_browser() && a.has_permission(s,"content.comment.read")).bind(a.id).bind(p.status).bind(l).bind(o).bind(format!("%{}%",p.search.unwrap_or_default())).bind(p.visibility).fetch_all(&self.0).await?;
        Ok(rows
            .into_iter()
            .map(crate::community::domain::post_text::project_reference)
            .collect())
    }
    pub async fn comment(&self, a: &Actor, s: Uuid, id: Uuid, v: CommentInput) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, a).await?;
        let post=sqlx::query("SELECT p.author_id FROM posts p WHERE p.id=$1 AND p.school_id=$2 AND p.audit_status='approved' AND p.visibility='visible' FOR SHARE OF p").bind(id).bind(s).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if let Some(parent) = v.parent_id {
            let valid:Option<bool>=sqlx::query_scalar("SELECT true FROM comments WHERE id=$1 AND post_id=$2 AND school_id=$3 AND audit_status='approved' AND visibility='visible' AND NOT deleted FOR SHARE").bind(parent).bind(id).bind(s).fetch_optional(&mut *tx).await?;
            if valid.is_none() {
                return Err(Error::NotFound);
            }
        }
        let cid = Uuid::now_v7();
        let policy = decisions::policy(&mut tx, s, true).await?;
        let status = if policy.mode == crate::community::domain::moderation::AuditMode::Auto {
            "approved"
        } else {
            "pending"
        };
        let item: Value=sqlx::query_scalar("INSERT INTO comments(id,school_id,post_id,author_id,parent_id,content,audit_status) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING to_jsonb(comments)").bind(cid).bind(s).bind(id).bind(a.id).bind(v.parent_id).bind(v.content.trim()).bind(status).fetch_one(&mut *tx).await?;
        if status == "approved" {
            decisions::record(
                &mut tx,
                &item,
                true,
                None,
                "approved",
                "学校自动审核策略",
                Some(policy.revision),
            )
            .await?;
            sqlx::query("INSERT INTO audit_events(id,school_id,actor_id,action,object_id,detail,request_id) VALUES($1,$2,NULL,'moderation.automatic',$3,$4,'system-policy')")
                .bind(Uuid::now_v7()).bind(s).bind(cid).bind(json!({"decision_source":"automatic","policy_revision":policy.revision,"object_kind":"comment"})).execute(&mut *tx).await?;
            sqlx::query("INSERT INTO notifications(id,school_id,account_id,kind,object_id) VALUES($1,$2,$3,'comment',$4)")
                .bind(Uuid::now_v7()).bind(s).bind(post.get::<Uuid,_>("author_id")).bind(cid).execute(&mut *tx).await?;
        }
        tx.commit().await?;
        Ok(item)
    }
    pub async fn comment_visibility(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: crate::community::domain::SetCommentVisibility,
    ) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::schools::south::adapter::postgres::permissions::authorize(
            &mut tx,
            a,
            s,
            "content.comment.visibility",
        )
        .await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let allowed: bool =
            sqlx::query_scalar("SELECT true WHERE $1::uuid IS NOT NULL AND $2::uuid IS NOT NULL")
                .bind(a.id)
                .bind(s)
                .fetch_one(&mut *tx)
                .await?;
        if !a.is_admin_browser() || !allowed {
            return Err(Error::Forbidden);
        }
        let current: Value = sqlx::query_scalar("SELECT to_jsonb(c) FROM comments c WHERE school_id=$1 AND id=$2 AND NOT deleted FOR UPDATE")
            .bind(s).bind(id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        if current["revision"].as_i64() != Some(v.revision) {
            return Err(Error::Conflict);
        }
        let item: Value = sqlx::query_scalar("UPDATE comments SET visibility=$3,revision=revision+1 WHERE school_id=$1 AND id=$2 RETURNING to_jsonb(comments)")
            .bind(s).bind(id).bind(v.visibility.as_str()).fetch_one(&mut *tx).await?;
        crate::audit::record(
            &mut tx,
            a,
            s,
            "comment.visibility",
            id,
            json!({"from":current["visibility"],"to":v.visibility,"revision":v.revision}),
        )
        .await?;
        tx.commit().await?;
        Ok(item)
    }
    pub async fn delete_comment(&self, a: &Actor, s: Uuid, id: Uuid, revision: i64) -> Result<()> {
        if a.is_admin_browser() {
            a.permission(s, "content.comment.delete")?;
        }
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        if a.is_admin_browser() {
            crate::schools::south::adapter::postgres::permissions::authorize(
                &mut tx,
                a,
                s,
                "content.comment.delete",
            )
            .await?;
        }
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let n=sqlx::query("UPDATE comments SET deleted=true,revision=revision+1 WHERE school_id=$1 AND id=$2 AND revision=$3 AND (author_id=$4 OR $5)").bind(s).bind(id).bind(revision).bind(a.id).bind(a.has_permission(s,"content.comment.delete")).execute(&mut *tx).await?.rows_affected();
        if n == 0 {
            return Err(Error::Conflict);
        }
        tx.commit().await?;
        Ok(())
    }
    pub async fn follow(&self, a: &Actor, s: Uuid, id: Uuid, add: bool) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM school_memberships m JOIN accounts a ON a.id=m.account_id WHERE m.school_id=$1 AND a.id=$2 AND a.active AND m.role<>'revoked')").bind(s).bind(id).fetch_one(&mut *tx).await?;
        if !exists {
            return Err(Error::NotFound);
        }
        if add {
            sqlx::query("WITH changed AS (INSERT INTO follows VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING target_id) INSERT INTO notifications(id,school_id,account_id,kind,object_id) SELECT $4,$1,target_id,'follow',$2 FROM changed")
                .bind(s)
                .bind(a.id)
                .bind(id)
                .bind(Uuid::now_v7())
                .execute(&mut *tx)
                .await?;
        } else {
            sqlx::query(
                "DELETE FROM follows WHERE school_id=$1 AND follower_id=$2 AND target_id=$3",
            )
            .bind(s)
            .bind(a.id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }
    pub async fn follows(&self, a: &Actor, s: Uuid) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        Ok(sqlx::query_scalar("SELECT jsonb_build_object('id',a.id,'display_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=a.id),a.display_name)) FROM follows f JOIN accounts a ON a.id=f.target_id WHERE f.school_id=$1 AND f.follower_id=$2").bind(s).bind(a.id).fetch_all(&self.0).await?)
    }
    pub async fn notifications(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
        kind: Option<crate::community::domain::notification_query::NotificationKind>,
    ) -> Result<Vec<Value>> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(s)
            .await?;
        let (limit, offset) = page.fetch_bounds()?;
        let query = format!(
            "SELECT to_jsonb(n) FROM notifications n WHERE ({}) AND ($5::text IS NULL OR n.kind=$5) ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4",
            include_str!("postgres/notification_visibility.sql")
        );
        Ok(sqlx::query_scalar(&query)
            .bind(s)
            .bind(a.id)
            .bind(limit)
            .bind(offset)
            .bind(kind.map(|value| value.as_str()))
            .fetch_all(&self.0)
            .await?)
    }
    pub async fn notification_summary(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> Result<crate::community::domain::notification_summary::NotificationSummary> {
        crate::schools::south::adapter::postgres::Repository(self.0.clone())
            .require_active(school)
            .await?;
        let query = format!(
            "SELECT count(*) FROM notifications n WHERE ({}) AND n.read_at IS NULL",
            include_str!("postgres/notification_visibility.sql")
        );
        let unread_count = sqlx::query_scalar(&query)
            .bind(school)
            .bind(actor.id)
            .fetch_one(&self.0)
            .await?;
        Ok(
            crate::community::domain::notification_summary::NotificationSummary {
                id: school,
                school_id: school,
                unread_count,
            },
        )
    }
    pub async fn read(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<()> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        sqlx::query("UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE school_id=$1 AND account_id=$2 AND id=$3").bind(s).bind(a.id).bind(id).execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn case(&self, a: &Actor, s: Uuid, v: ReportInput) -> Result<Value> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, a, s).await?;
        let post = v.post_id;
        sqlx::query("SELECT id FROM posts WHERE school_id=$1 AND id=$2 AND visibility<>'deleted' AND (author_id=$3 OR $4 OR (audit_status='approved' AND visibility='visible'))")
            .bind(s).bind(post).bind(a.id).bind(a.has_permission(s,"content.post.read")).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
        let item=sqlx::query_scalar("INSERT INTO cases(id,school_id,account_id,kind,post_id,content,contact,images) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING to_jsonb(cases)-'handled_at'-'handled_by'-'submitted_ip'-'deleted_by'-'submission_key'").bind(Uuid::now_v7()).bind(s).bind(a.id).bind("report").bind(post).bind(&v.content).bind(&v.contact).bind(json!(v.images)).fetch_one(&mut *tx).await?;
        tx.commit().await?;
        Ok(item)
    }
}

impl crate::community::south::port::Store for Repository {
    async fn hot_posts(
        &self,
        school: Uuid,
        query: crate::community::domain::hot_posts::HotPostsQuery,
        policy: crate::community::domain::hot_posts::HotPostPolicy,
    ) -> Result<crate::community::domain::hot_posts::HotPostsResult> {
        Repository::hot_posts(self, school, query, policy).await
    }
    async fn interaction_state(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
    ) -> Result<crate::community::domain::interaction::PostInteractionState> {
        Repository::interaction_state(self, actor, school, post).await
    }
    async fn recommendation_preview(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<Value> {
        Repository::recommendation_preview(self, a, s, id).await
    }
    async fn recommend_post(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        input: crate::community::domain::post_recommendation::RecommendPost,
    ) -> Result<(Value, bool)> {
        Repository::recommend_post(self, a, s, id, input).await
    }
    async fn recommendations(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        record: Option<Uuid>,
        page: Page,
    ) -> Result<Vec<Value>> {
        Repository::recommendations(self, a, s, id, record, page).await
    }

    async fn management_list(
        &self,
        a: &Actor,
        s: Uuid,
        f: PostManagementFilters,
    ) -> Result<PostManagementPage> {
        Repository::management_list(self, a, s, f).await
    }

    async fn management_detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<PostManagementView> {
        Repository::management_detail(self, a, s, id).await
    }

    async fn management_write(
        &self,
        a: &Actor,
        s: Uuid,
        id: Option<Uuid>,
        v: PostInput,
    ) -> Result<PostManagementView> {
        Repository::management_write(self, a, s, id, v).await
    }

    async fn management_pin(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: PinPostInput,
    ) -> Result<PostManagementView> {
        Repository::management_pin(self, a, s, id, v).await
    }

    async fn management_status(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: SetPostStatusInput,
    ) -> Result<PostManagementView> {
        Repository::management_status(self, a, s, id, v).await
    }

    async fn management_delete(&self, a: &Actor, s: Uuid, id: Uuid, revision: i64) -> Result<()> {
        Repository::management_delete(self, a, s, id, revision).await
    }

    async fn management_reorder(&self, a: &Actor, s: Uuid, v: ReorderPostsInput) -> Result<i64> {
        Repository::management_reorder(self, a, s, v).await
    }

    async fn check_post_import_access(&self, a: &Actor, s: Uuid) -> Result<()> {
        Repository::check_post_import_access(self, a, s).await
    }
    async fn import_preview(
        &self,
        a: &Actor,
        s: Uuid,
        file_digest: String,
        rows: Vec<ImportRow>,
        errors: Vec<ImportRowError>,
    ) -> Result<PostImportPreview> {
        Repository::import_preview(self, a, s, file_digest, rows, errors).await
    }

    async fn import_detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<PostImportPreview> {
        Repository::import_detail(self, a, s, id).await
    }

    async fn import_commit(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: CommitPostImport,
    ) -> Result<PostImportPreview> {
        Repository::import_commit(self, a, s, id, v).await
    }

    async fn reviews(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
        id: Option<Uuid>,
    ) -> Result<Vec<crate::community::domain::review::PostReview>> {
        Repository::reviews(self, a, s, page, id).await
    }
    async fn validate_media(&self, s: Uuid, images: &[String]) -> Result<()> {
        Repository::validate_media(self, s, images).await
    }
    async fn check_words(&self, s: Uuid, content: &str) -> Result<()> {
        Repository::check_words(self, s, content).await
    }
    async fn posts(&self, a: &Actor, s: Uuid, p: Page) -> Result<Vec<Value>> {
        Repository::posts(self, a, s, p).await
    }
    async fn detail(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<Value> {
        Repository::detail(self, a, s, id).await
    }
    async fn create(&self, a: &Actor, s: Uuid, v: PostInput) -> Result<Value> {
        Repository::create(self, a, s, v).await
    }
    async fn update(&self, a: &Actor, s: Uuid, id: Uuid, v: PostInput) -> Result<Value> {
        Repository::update(self, a, s, id, v).await
    }
    async fn delete_post(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        revision: i64,
    ) -> Result<()> {
        Repository::delete_post(self, actor, school, post, revision).await
    }
    async fn moderate(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: Decision,
        comment: bool,
    ) -> Result<Value> {
        Repository::moderate(self, a, s, id, v, comment).await
    }
    async fn react(&self, a: &Actor, s: Uuid, id: Uuid, kind: &str, add: bool) -> Result<()> {
        Repository::react(self, a, s, id, kind, add).await
    }
    async fn reactions(&self, a: &Actor, s: Uuid) -> Result<Vec<Value>> {
        Repository::reactions(self, a, s).await
    }
    async fn comments(&self, a: &Actor, s: Uuid, id: Option<Uuid>, p: Page) -> Result<Vec<Value>> {
        Repository::comments(self, a, s, id, p).await
    }
    async fn comment(&self, a: &Actor, s: Uuid, id: Uuid, v: CommentInput) -> Result<Value> {
        Repository::comment(self, a, s, id, v).await
    }
    async fn comment_visibility(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: crate::community::domain::SetCommentVisibility,
    ) -> Result<Value> {
        Repository::comment_visibility(self, a, s, id, v).await
    }
    async fn delete_comment(&self, a: &Actor, s: Uuid, id: Uuid, revision: i64) -> Result<()> {
        Repository::delete_comment(self, a, s, id, revision).await
    }
    async fn follow(&self, a: &Actor, s: Uuid, id: Uuid, add: bool) -> Result<()> {
        Repository::follow(self, a, s, id, add).await
    }
    async fn follows(&self, a: &Actor, s: Uuid) -> Result<Vec<Value>> {
        Repository::follows(self, a, s).await
    }
    async fn notifications(
        &self,
        a: &Actor,
        s: Uuid,
        page: Page,
        kind: Option<crate::community::domain::notification_query::NotificationKind>,
    ) -> Result<Vec<Value>> {
        Repository::notifications(self, a, s, page, kind).await
    }
    async fn notification_summary(
        &self,
        actor: &Actor,
        school: Uuid,
    ) -> Result<crate::community::domain::notification_summary::NotificationSummary> {
        Repository::notification_summary(self, actor, school).await
    }
    async fn read(&self, a: &Actor, s: Uuid, id: Uuid) -> Result<()> {
        Repository::read(self, a, s, id).await
    }
    async fn cases(&self, a: &Actor, s: Uuid, page: Page) -> Result<Vec<Value>> {
        Repository::cases(self, a, s, page).await
    }
    async fn case(&self, a: &Actor, s: Uuid, v: ReportInput) -> Result<Value> {
        Repository::case(self, a, s, v).await
    }
    async fn resolve(
        &self,
        a: &Actor,
        s: Uuid,
        id: Uuid,
        v: ResolveCaseInput,
    ) -> Result<CaseManagementView> {
        Repository::resolve(self, a, s, id, v).await
    }
}
