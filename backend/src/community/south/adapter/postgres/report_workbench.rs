use super::{Repository, comments, post_management};
use crate::business::{Actor, Error, Page, Result, require, text};
use crate::community::domain::{
    CommentVisibility,
    case::{DispositionAction, DispositionInput, ReportQueueQuery},
};
use crate::schools::south::adapter::postgres::permissions::authorize;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

pub(super) async fn queue(
    repo: &Repository,
    actor: &Actor,
    school: Uuid,
    query: ReportQueueQuery,
) -> Result<Value> {
    require(
        query
            .state
            .as_deref()
            .is_none_or(|value| matches!(value, "open" | "closed")),
        "处理状态无效",
    )?;
    require(
        query
            .target_type
            .as_deref()
            .is_none_or(|value| matches!(value, "post" | "comment")),
        "举报目标无效",
    )?;
    require(
        query
            .sort
            .as_deref()
            .is_none_or(|value| matches!(value, "oldest" | "newest")),
        "排序无效",
    )?;
    require(
        !matches!((query.created_from, query.created_to), (Some(from), Some(to)) if from > to),
        "举报时间区间无效",
    )?;
    let (size, offset) = Page {
        page: query.page,
        page_size: query.size,
        ..Page::default()
    }
    .bounds()?;
    let search = text(query.search.as_deref().unwrap_or(""), 0, 200)?;
    let mut tx = repo.0.begin().await?;
    authorize(&mut tx, actor, school, "content.case.read").await?;
    crate::schools::south::adapter::postgres::profiles::share_active_school(&mut tx, school)
        .await?;
    let result = sqlx::query_scalar(include_str!("report_queue.sql"))
        .bind(school)
        .bind(actor.id)
        .bind(query.target_type)
        .bind(query.created_from)
        .bind(query.created_to)
        .bind(query.comment_id)
        .bind(query.post_id)
        .bind(search)
        .bind(query.state.as_deref() != Some("closed"))
        .bind(query.sort.as_deref() != Some("newest"))
        .bind(size)
        .bind(offset)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(result)
}

pub(super) async fn detail(
    repo: &Repository,
    actor: &Actor,
    school: Uuid,
    id: Uuid,
) -> Result<Value> {
    let mut tx = repo.0.begin().await?;
    authorize(&mut tx, actor, school, "content.case.read").await?;
    crate::schools::south::adapter::postgres::profiles::share_active_school(&mut tx, school)
        .await?;
    let result = sqlx::query_scalar(include_str!("report_workbench.sql"))
        .bind(school)
        .bind(id)
        .bind(actor.id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(Error::NotFound)?;
    tx.commit().await?;
    Ok(result)
}

fn action_permissions(
    action: DispositionAction,
    is_comment: bool,
) -> Result<Option<(&'static str, &'static str)>> {
    use DispositionAction::*;
    match (action, is_comment) {
        (TakePostOffline, false) => Ok(Some(("content.post.read", "content.post.visibility"))),
        (HideComment, true) => Ok(Some(("content.comment.read", "content.comment.visibility"))),
        (DeleteTarget, true) => Ok(Some(("content.comment.read", "content.comment.delete"))),
        (DeleteTarget, false) => Ok(Some(("content.post.read", "content.post.delete"))),
        (UpholdNoAction | Dismiss, _) => Ok(None),
        _ => Err(Error::Invalid("动作与举报目标不匹配".into())),
    }
}

struct ContentTarget {
    school: Uuid,
    id: Uuid,
    is_comment: bool,
    revision: i64,
}

async fn moderate(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    target: ContentTarget,
    disposition: Uuid,
    case_id: Uuid,
    input: &DispositionInput,
) -> Result<Value> {
    use DispositionAction::*;
    let ContentTarget {
        school,
        id: target,
        is_comment,
        revision,
    } = target;
    let previous: Value = if is_comment {
        comments::lock_live_post(tx, school, target)
            .await
            .map_err(missing_conflict)?;
        sqlx::query_scalar("SELECT jsonb_build_object('visibility',visibility,'deleted',deleted,'revision',revision) FROM comments WHERE school_id=$1 AND id=$2 FOR UPDATE")
            .bind(school).bind(target).fetch_optional(&mut **tx).await?.ok_or(Error::Conflict)?
    } else {
        post_management::locked(tx, school, target, revision)
            .await
            .map_err(missing_conflict)?
    };
    if previous["revision"].as_i64() != Some(revision)
        || previous["deleted"] == true
        || (input.action == HideComment && previous["visibility"] != "visible")
        || (input.action == TakePostOffline && previous["visibility"] == "offline")
    {
        return Err(Error::Conflict);
    }
    let current = if is_comment {
        comments::moderate_comment(
            tx,
            actor,
            school,
            target,
            comments::CommentDisposition {
                revision,
                visibility: (input.action == HideComment).then_some(CommentVisibility::Hidden),
                reason: Some(&input.note),
                case_id: Some(case_id),
                disposition_id: Some(disposition),
            },
        )
        .await?
    } else {
        post_management::change_linked(
            tx,
            actor,
            (school, target),
            revision,
            Some(if input.action == DeleteTarget {
                "deleted"
            } else {
                "offline"
            }),
            None,
            (&input.note, Some(disposition)),
        )
        .await?
    };
    Ok(
        json!({"before":previous["visibility"],"after":if current["deleted"]==true {json!("deleted")} else {current["visibility"].clone()},
        "previous_revision":revision,"revision":current["revision"]}),
    )
}

fn missing_conflict(error: Error) -> Error {
    match error {
        Error::NotFound => Error::Conflict,
        other => other,
    }
}

pub(super) async fn dispose(
    repo: &Repository,
    actor: &Actor,
    school: Uuid,
    id: Uuid,
    input: DispositionInput,
) -> Result<(Value, bool)> {
    let mut tx = crate::media::south::adapter::lifecycle::begin(&repo.0).await?;
    authorize(&mut tx, actor, school, "content.case.read").await?;
    authorize(&mut tx, actor, school, "content.case.resolve").await?;
    crate::miniapp_users::south::adapter::postgres::guard_write(&mut tx, actor, school).await?;
    let (state, revision, post, comment): (String, i64, Option<Uuid>, Option<Uuid>) = sqlx::query_as(
        "SELECT state,revision,post_id,comment_id FROM cases WHERE school_id=$1 AND id=$2 AND kind='report' AND deleted_at IS NULL FOR UPDATE")
        .bind(school).bind(id).fetch_optional(&mut *tx).await?.ok_or(Error::NotFound)?;
    if let Some((read, action)) = action_permissions(input.action, comment.is_some())? {
        authorize(&mut tx, actor, school, read).await?;
        authorize(&mut tx, actor, school, action).await?;
    }
    let command = serde_json::to_value(&input).map_err(|_| Error::Unavailable)?;
    let replay: Option<(Value, Value)> = sqlx::query_as("SELECT command,result FROM report_dispositions WHERE school_id=$1 AND case_id=$2 AND actor_id=$3 AND request_id=$4")
        .bind(school).bind(id).bind(actor.id).bind(input.request_id).fetch_optional(&mut *tx).await?;
    if let Some((original, result)) = replay {
        if original != command {
            return Err(Error::Conflict);
        }
        tx.commit().await?;
        return Ok((result, true));
    }
    if state != "open" || revision != input.case_revision {
        return Err(Error::Conflict);
    }
    let disposition = Uuid::now_v7();
    let effect = if let Some(target_revision) = input.target_revision {
        let target = comment.or(post).ok_or(Error::Conflict)?;
        moderate(
            &mut tx,
            actor,
            ContentTarget {
                school,
                id: target,
                is_comment: comment.is_some(),
                revision: target_revision,
            },
            disposition,
            id,
            &input,
        )
        .await?
    } else {
        Value::Null
    };
    let next = if input.action == DispositionAction::Dismiss {
        "dismissed"
    } else {
        "resolved"
    };
    let public_resolution = if next == "dismissed" {
        "举报已驳回"
    } else {
        "举报已处理"
    };
    let (handled_at, new_revision): (chrono::DateTime<chrono::Utc>, i64) = sqlx::query_as("UPDATE cases SET state=$3,resolution=$4,handled_by=$5,handled_at=clock_timestamp(),updated_at=clock_timestamp(),revision=revision+1 WHERE school_id=$1 AND id=$2 RETURNING handled_at,revision")
        .bind(school).bind(id).bind(next).bind(public_resolution).bind(actor.id).fetch_one(&mut *tx).await?;
    let result = json!({"id":disposition,"case_id":id,"state":next,"case_revision":new_revision,"action":input.action,
        "effect":effect,"reason_code":input.reason_code,"note":input.note,"handled_at":handled_at,"actor_id":actor.id});
    sqlx::query("INSERT INTO report_dispositions(id,school_id,case_id,actor_id,request_id,command,result) VALUES ($1,$2,$3,$4,$5,$6,$7)")
        .bind(disposition).bind(school).bind(id).bind(actor.id).bind(input.request_id).bind(command).bind(&result).execute(&mut *tx).await?;
    crate::audit::south::adapter::postgres::record(&mut tx, actor, school, "case.resolve", id,
        json!({"disposition_id":disposition,"previous_revision":revision,"revision":new_revision,"state":next,
            "action":input.action,"reason_code":input.reason_code,"handled_at":handled_at,"effect":effect})).await?;
    tx.commit().await?;
    Ok((result, false))
}
