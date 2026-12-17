use super::*;
use crate::community::domain::CommentLikeState;
use std::collections::HashMap;

impl Repository {
    pub async fn set_comment_like(
        &self,
        actor: &Actor,
        school: Uuid,
        comment: Uuid,
        liked: bool,
    ) -> Result<CommentLikeState> {
        let mut tx = crate::media::south::adapter::lifecycle::begin(&self.0).await?;
        let participants: Vec<Uuid> = sqlx::query_scalar(
            "SELECT c.author_id FROM comments c WHERE c.school_id=$1 AND c.id=$2
             UNION SELECT p.author_id FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
             WHERE c.school_id=$1 AND c.id=$2",
        )
        .bind(school)
        .bind(comment)
        .fetch_all(&mut *tx)
        .await?;
        crate::miniapp_users::south::adapter::postgres::guard_write_with_accounts(
            &mut tx,
            actor,
            school,
            &participants,
        )
        .await?;
        let post: Uuid = sqlx::query_scalar(
            "SELECT p.id FROM posts p JOIN accounts owner ON owner.id=p.author_id
             WHERE p.school_id=$1 AND p.id=(SELECT c.post_id FROM comments c WHERE c.school_id=$1 AND c.id=$2)
             AND p.author_id=ANY($4) AND owner.lifecycle_state='active' AND linjian_post_public(p)
             AND NOT linjian_post_disliked(p.school_id,p.id,$3) FOR SHARE OF p,owner",
        )
        .bind(school)
        .bind(comment)
        .bind(actor.id)
        .bind(&participants)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::NotFound)?;
        sqlx::query(
            "SELECT c.id FROM comments c JOIN accounts author ON author.id=c.author_id
             WHERE c.school_id=$1 AND c.id=$2 AND c.post_id=$3 AND c.author_id=ANY($5)
             AND c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted
             AND author.lifecycle_state='active' AND NOT linjian_comment_disliked(c.school_id,c.id,$4)
             FOR NO KEY UPDATE OF c FOR SHARE OF author",
        )
        .bind(school)
        .bind(comment)
        .bind(post)
        .bind(actor.id)
        .bind(&participants)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::NotFound)?;
        if liked {
            crate::miniapp_users::south::adapter::postgres::phone::require_verified(&mut tx, actor)
                .await?;
            sqlx::query(
                "INSERT INTO comment_reactions (school_id,comment_id,account_id)
                 VALUES ($1,$2,$3) ON CONFLICT (comment_id,account_id) DO NOTHING",
            )
            .bind(school)
            .bind(comment)
            .bind(actor.id)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query("DELETE FROM comment_reactions WHERE school_id=$1 AND comment_id=$2 AND account_id=$3")
                .bind(school).bind(comment).bind(actor.id).execute(&mut *tx).await?;
        }
        let (like_count, liked) = sqlx::query_as::<_, (i64, bool)>(
            "SELECT count(*), coalesce(bool_or(voter=$3),false)
             FROM linjian_comment_live_reactions($1,$2) AS voters(voter)",
        )
        .bind(school)
        .bind(comment)
        .bind(actor.id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(CommentLikeState {
            id: comment,
            school_id: school,
            post_id: post,
            liked,
            like_count,
        })
    }

    pub(super) async fn project_comment_likes(
        &self,
        actor: &Actor,
        school: Uuid,
        post: Uuid,
        rows: &mut [Value],
        threads: bool,
    ) -> Result<()> {
        let mut items = Vec::new();
        for row in rows {
            if !threads {
                items.push(row);
            } else if let Some(fields) = row.as_object_mut() {
                for (key, value) in fields {
                    if key == "root" {
                        items.push(value);
                    } else if key == "replies"
                        && let Some(replies) = value.as_array_mut()
                    {
                        items.extend(replies.iter_mut());
                    }
                }
            }
        }
        let ids: Vec<_> = items
            .iter()
            .filter_map(|item| like_projection_id(item))
            .collect();
        if ids.is_empty() {
            return Ok(());
        }
        let states: HashMap<_, _> = sqlx::query_as::<_, (Uuid, i64, bool, bool)>(include_str!(
            "comment_like_projection.sql"
        ))
        .bind(school)
        .bind(post)
        .bind(actor.id)
        .bind(ids)
        .bind(actor.is_admin_browser())
        .bind(&actor.session_hash)
        .fetch_all(&self.0)
        .await?
        .into_iter()
        .map(|(id, count, liked, can_like)| (id, (count, liked, can_like)))
        .collect();
        for item in items {
            if let Some((count, liked, can_like)) =
                like_projection_id(item).and_then(|id| states.get(&id))
            {
                item["like_count"] = (*count).into();
                item["liked"] = (*liked).into();
                item["can_like"] = (*can_like).into();
            }
        }
        Ok(())
    }
}

fn like_projection_id(item: &Value) -> Option<Uuid> {
    if item["state"] == "personally_hidden" {
        return None;
    }
    item["id"].as_str()?.parse().ok()
}
