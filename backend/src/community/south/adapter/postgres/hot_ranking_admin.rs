use super::{
    Repository,
    hot_posts::{Ranking, clock, manual_ids, settings},
};
use crate::{
    audit::south::adapter::postgres::record,
    business::{Actor, Error, Result, require},
    community::domain::hot_posts::*,
    schools::south::adapter::postgres::{permissions, profiles::share_active_school},
};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use sqlx::{FromRow, PgConnection, Row, postgres::PgRow};
use uuid::Uuid;

const PAGE_SIZE: i64 = 20;

impl FromRow<'_, PgRow> for Recommendation {
    fn from_row(row: &PgRow) -> std::result::Result<Self, sqlx::Error> {
        Ok(Self {
            id: row.try_get("id")?,
            school_id: row.try_get("school_id")?,
            period: row.try_get("period")?,
            post_id: row.try_get("post_id")?,
            starts_at: row.try_get("starts_at")?,
            ends_at: row.try_get("ends_at")?,
            priority: row.try_get("priority")?,
            reason: row.try_get("reason")?,
            revision: row.try_get("revision")?,
            terminated_at: row.try_get("terminated_at")?,
            termination: row.try_get("termination")?,
        })
    }
}

fn document(item: &Recommendation, now: DateTime<Utc>) -> Value {
    let mut value = json!(item);
    value["status"] = json!(match item.termination.as_deref() {
        Some("withdrawn") => "withdrawn",
        Some(_) => "invalidated",
        None if item.ends_at <= now => "expired",
        None if now < item.starts_at => "scheduled",
        None => "active",
    });
    value
}

async fn lock_settings(connection: &mut PgConnection, school: Uuid) -> Result<Settings> {
    sqlx::query("INSERT INTO school_hot_rankings(school_id) VALUES($1) ON CONFLICT DO NOTHING")
        .bind(school)
        .execute(&mut *connection)
        .await?;
    sqlx::query("SELECT school_id FROM school_hot_rankings WHERE school_id=$1 FOR UPDATE")
        .bind(school)
        .fetch_one(&mut *connection)
        .await?;
    settings(connection, school).await
}

async fn schedule(
    connection: &mut PgConnection,
    school: Uuid,
    period: Period,
    now: DateTime<Utc>,
) -> Result<Vec<Recommendation>> {
    Ok(sqlx::query_as("SELECT * FROM school_hot_recommendations WHERE school_id=$1 AND period=$2 AND terminated_at IS NULL AND ends_at>$3")
        .bind(school).bind(period.key()).bind(now).fetch_all(connection).await?)
}

async fn recommendation(
    connection: &mut PgConnection,
    school: Uuid,
    id: Uuid,
) -> Result<Recommendation> {
    sqlx::query_as(
        "SELECT * FROM school_hot_recommendations WHERE school_id=$1 AND id=$2 FOR UPDATE",
    )
    .bind(school)
    .bind(id)
    .fetch_optional(connection)
    .await?
    .ok_or(Error::NotFound)
}

async fn check_post(
    connection: &mut PgConnection,
    school: Uuid,
    post: Uuid,
    lock: bool,
) -> Result<()> {
    let sql = if lock {
        "SELECT linjian_post_public(posts) FROM posts WHERE school_id=$1 AND id=$2 FOR UPDATE"
    } else {
        "SELECT linjian_post_public(posts) FROM posts WHERE school_id=$1 AND id=$2"
    };
    if sqlx::query_scalar(sql)
        .bind(school)
        .bind(post)
        .fetch_optional(connection)
        .await?
        == Some(true)
    {
        Ok(())
    } else {
        Err(Error::HotRankingPostUnavailable)
    }
}

fn validate_schedule(
    items: &[Recommendation],
    settings: &Settings,
    period: Period,
    now: DateTime<Utc>,
) -> Result<()> {
    let conflicts = schedule_conflicts(items, settings.capacity(period), now);
    if conflicts.is_empty() {
        Ok(())
    } else {
        Err(Error::HotRankingConflict(conflicts))
    }
}

async fn save_settings(
    connection: &mut PgConnection,
    actor: &Actor,
    school: Uuid,
    mut next: Settings,
) -> Result<Value> {
    next.normalize()?;
    let previous = lock_settings(connection, school).await?;
    if previous.revision != next.revision {
        return Err(Error::Conflict);
    }
    let now = clock(connection).await?;
    for period in [Period::Week, Period::Month] {
        let items = schedule(connection, school, period, now).await?;
        validate_schedule(&items, &next, period, now)?;
    }
    next.revision += 1;
    sqlx::query("UPDATE school_hot_rankings SET week_enabled=$2,month_enabled=$3,week_limit=$4,month_limit=$5,default_period=$6,revision=$7 WHERE school_id=$1")
        .bind(school).bind(next.week_enabled).bind(next.month_enabled).bind(i16::from(next.week_limit)).bind(i16::from(next.month_limit))
        .bind(next.default_period.map(Period::key)).bind(next.revision).execute(&mut *connection).await?;
    record(
        connection,
        actor,
        school,
        "hot_ranking.settings.published",
        school,
        json!({"before": previous, "after": next}),
    )
    .await?;
    Ok(json!(next))
}

async fn save(
    connection: &mut PgConnection,
    actor: &Actor,
    school: Uuid,
    id: Option<Uuid>,
    input: RecommendationInput,
) -> Result<Value> {
    let period = input.period;
    check_post(connection, school, input.post_id, true).await?;
    let settings = lock_settings(connection, school).await?;
    let now = clock(connection).await?;
    let mut next = input.build(school, id.unwrap_or_else(Uuid::now_v7), now)?;
    let previous = if let Some(id) = id {
        let previous = recommendation(connection, school, id).await?;
        if previous.revision != next.revision
            || previous.termination.is_some()
            || previous.ends_at <= now
        {
            return Err(Error::Conflict);
        }
        require(
            previous.period == next.period && previous.post_id == next.post_id,
            "不可更改推荐的榜单或帖子",
        )?;
        Some(previous)
    } else {
        require(next.revision == 0, "新推荐的版本必须为零")?;
        None
    };
    next.revision += 1;
    let mut items = schedule(connection, school, period, now).await?;
    items.retain(|item| item.id != next.id);
    items.push(next.clone());
    validate_schedule(&items, &settings, period, now)?;
    if previous.is_some() {
        sqlx::query("UPDATE school_hot_recommendations SET starts_at=$3,ends_at=$4,priority=$5,reason=$6,revision=$7 WHERE school_id=$1 AND id=$2")
            .bind(school).bind(next.id).bind(next.starts_at).bind(next.ends_at).bind(next.priority).bind(&next.reason).bind(next.revision)
            .execute(&mut *connection).await?;
    } else {
        sqlx::query("INSERT INTO school_hot_recommendations(id,school_id,period,post_id,starts_at,ends_at,priority,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
            .bind(next.id).bind(school).bind(period.key()).bind(next.post_id).bind(next.starts_at).bind(next.ends_at).bind(next.priority).bind(&next.reason)
            .execute(&mut *connection).await?;
    }
    record(
        connection,
        actor,
        school,
        if previous.is_some() {
            "hot_ranking.recommendation.updated"
        } else {
            "hot_ranking.recommendation.published"
        },
        next.id,
        json!({"before": previous, "after": next, "reason": next.reason}),
    )
    .await?;
    Ok(document(&next, now))
}

async fn withdraw(
    connection: &mut PgConnection,
    actor: &Actor,
    school: Uuid,
    id: Uuid,
    revision: i64,
) -> Result<Value> {
    lock_settings(connection, school).await?;
    let now = clock(connection).await?;
    let previous = recommendation(connection, school, id).await?;
    if previous.revision != revision || previous.termination.is_some() || previous.ends_at <= now {
        return Err(Error::Conflict);
    }
    let next = sqlx::query_as("UPDATE school_hot_recommendations SET terminated_at=$3,termination='withdrawn',revision=revision+1 WHERE school_id=$1 AND id=$2 RETURNING *")
        .bind(school).bind(id).bind(now).fetch_one(&mut *connection).await?;
    record(
        connection,
        actor,
        school,
        "hot_ranking.recommendation.withdrawn",
        id,
        json!({"before": previous, "after": next, "reason": "withdrawn"}),
    )
    .await?;
    Ok(document(&next, now))
}

async fn list(
    connection: &mut PgConnection,
    school: Uuid,
    query: RecommendationQuery,
) -> Result<Value> {
    let page = query.page.unwrap_or(1).max(1);
    let now = clock(connection).await?;
    let statuses = ["withdrawn", "invalidated", "expired", "scheduled", "active"];
    require(
        query
            .status
            .as_deref()
            .is_none_or(|status| statuses.contains(&status)),
        "推荐状态无效",
    )?;
    let items: Vec<Recommendation> = sqlx::query_as("SELECT * FROM school_hot_recommendations WHERE school_id=$1 AND period=$2 AND ($3::text IS NULL OR $3=CASE WHEN termination='withdrawn' THEN 'withdrawn' WHEN termination IS NOT NULL THEN 'invalidated' WHEN ends_at<=$4 THEN 'expired' WHEN starts_at>$4 THEN 'scheduled' ELSE 'active' END) ORDER BY starts_at DESC,id DESC LIMIT $5 OFFSET $6")
        .bind(school).bind(query.period.key()).bind(query.status).bind(now).bind(PAGE_SIZE+1).bind(i64::from(page-1)*PAGE_SIZE).fetch_all(&mut *connection).await?;
    let post_ids: Vec<Uuid> = items
        .iter()
        .take(PAGE_SIZE as usize)
        .map(|item| item.post_id)
        .collect();
    let contents: std::collections::HashMap<Uuid, String> = sqlx::query_as::<_, (Uuid, String)>("SELECT id, content FROM posts WHERE school_id=$1 AND id=ANY($2) AND linjian_post_public(posts)")
        .bind(school).bind(&post_ids).fetch_all(connection).await?.into_iter().collect();
    Ok(
        json!({"has_more": items.len() as i64 > PAGE_SIZE, "items": items.iter().take(PAGE_SIZE as usize).map(|item| {
            let mut value = document(item, now);
            value["post_excerpt"] = json!(contents.get(&item.post_id).map(|content| crate::community::domain::post_text::display_label("", content, false)));
            value
        }).collect::<Vec<_>>() }),
    )
}

async fn preview(connection: &mut PgConnection, school: Uuid, input: Preview) -> Result<Value> {
    let observed_at = clock(connection).await?;
    let period = input.period;
    let at = input.at.unwrap_or(observed_at);
    require(
        (at - observed_at).num_days().unsigned_abs() <= 366,
        "预览时间须在当前一年内",
    )?;
    let mut settings = match input.settings {
        Some(settings) => settings,
        None => settings(connection, school).await?,
    };
    settings.normalize()?;
    let mut items = schedule(connection, school, period, observed_at.min(at)).await?;
    let draft_id = if let Some(recommendation) = input.recommendation {
        require(recommendation.period == period, "推荐周期与预览周期不一致")?;
        check_post(connection, school, recommendation.post_id, false).await?;
        let next = recommendation.build(
            school,
            input.recommendation_id.unwrap_or_else(Uuid::now_v7),
            observed_at,
        )?;
        if input.recommendation_id.is_some() {
            let previous = items
                .iter()
                .find(|item| item.id == next.id)
                .ok_or(Error::NotFound)?;
            require(previous.post_id == next.post_id, "不可更改推荐的帖子")?;
        }
        items.retain(|item| item.id != next.id);
        let post_id = next.post_id;
        items.push(next);
        Some(post_id)
    } else {
        None
    };
    let conflicts = schedule_conflicts(&items, settings.capacity(period), observed_at);
    let manual = manual_ids(&items, at);
    let board_limit = settings.limit(period);
    let effective_limit = if settings.enabled(period) {
        board_limit
    } else {
        0
    };
    let rows = Ranking {
        school,
        period,
        at,
        observed_at,
        board_limit,
        effective_limit,
        manual: &manual,
        viewer: None,
    }
    .read(connection)
    .await?;
    let position = draft_id
        .and_then(|post_id| {
            rows.iter()
                .find(|item| item.id == post_id && manual.contains(&post_id))
        })
        .map(|item| item.rank);
    let rows: Vec<_> = rows
        .into_iter()
        .map(|item| {
            let mut value = json!(item);
            value["recommended"] = json!(manual.contains(&item.id));
            value
        })
        .collect();
    Ok(
        json!({"period": period, "at": at, "observed_at": observed_at, "items": rows, "conflicts": conflicts,
        "available_slots": settings.capacity(period).saturating_sub(manual.len()), "position": position }),
    )
}

pub(super) async fn execute(
    repository: &Repository,
    actor: &Actor,
    school: Uuid,
    command: AdminCommand,
) -> Result<Value> {
    let mut transaction = repository.0.begin().await?;
    if matches!(command, AdminCommand::Preview(..)) {
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            .execute(&mut *transaction)
            .await?;
    }
    permissions::authorize(
        &mut transaction,
        actor,
        school,
        "operation.hot-ranking.read",
    )
    .await?;
    if command.requires_manage() {
        permissions::authorize(
            &mut transaction,
            actor,
            school,
            "operation.hot-ranking.manage",
        )
        .await?;
    }
    share_active_school(&mut transaction, school).await?;
    let result = match command {
        AdminCommand::Settings => json!(settings(&mut transaction, school).await?),
        AdminCommand::SaveSettings(next) => {
            save_settings(&mut transaction, actor, school, next).await?
        }
        AdminCommand::List(query) => list(&mut transaction, school, query).await?,
        AdminCommand::Save(id, input) => save(&mut transaction, actor, school, id, input).await?,
        AdminCommand::Withdraw(id, revision) => {
            withdraw(&mut transaction, actor, school, id, revision).await?
        }
        AdminCommand::Preview(input, _) => preview(&mut transaction, school, input).await?,
        AdminCommand::Candidates(search) => {
            let search = search.trim();
            require(
                (1..=100).contains(&search.chars().count()),
                "请输入 1–100 个字符的帖子标题或 ID",
            )?;
            let see_private = if actor.has_permission(school, "content.post.read") {
                permissions::authorize(&mut transaction, actor, school, "content.post.read")
                    .await
                    .is_ok()
            } else {
                false
            };
            let pattern = format!(
                "%{}%",
                search
                    .replace('\\', "\\\\")
                    .replace('%', "\\%")
                    .replace('_', "\\_")
            );
            let items: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('id',id,'title',title,'eligible',linjian_post_public(posts),'reason',CASE WHEN NOT linjian_post_public(posts) THEN 'post_unavailable' END) FROM posts WHERE school_id=$1 AND (id=$2 OR title ILIKE $3) AND ($4 OR linjian_post_public(posts)) ORDER BY display_published_at DESC,id LIMIT 20")
                .bind(school).bind(Uuid::parse_str(search).ok()).bind(pattern).bind(see_private).fetch_all(&mut *transaction).await?;
            json!({"items": items})
        }
    };
    transaction.commit().await?;
    Ok(result)
}
