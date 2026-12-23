use super::{
    Operation, Repository, Tx, audit, cursor, decode_cursor, lock_accounts, miniapp, platform,
};
use crate::{
    business::{Actor, Error, Result, require, text},
    direct_messages::domain::{
        ModerationQuery, ModerationView, ModeratorListQuery, Query, SettingsChange,
    },
};
use chrono::{DateTime, Utc};
use serde_json::{Value, json};
use uuid::Uuid;

const SETTINGS_ID: Uuid = Uuid::from_u128(0x00000000000040008000000000000002);
const SCHOOL_PERMISSION: &str = "content.direct_message.read";

pub(super) async fn enabled(tx: &mut Tx<'_>, lock: bool) -> Result<bool> {
    let query = if lock {
        "SELECT enabled FROM dm_settings WHERE singleton FOR SHARE"
    } else {
        "SELECT enabled FROM dm_settings WHERE singleton"
    };
    Ok(sqlx::query_scalar(query).fetch_one(&mut **tx).await?)
}

async fn settings(tx: &mut Tx<'_>) -> Result<Value> {
    Ok(sqlx::query_scalar("SELECT jsonb_build_object('enabled',enabled,'revision',revision,'changed_at',changed_at,'include_prior_history',include_prior_history) FROM dm_settings WHERE singleton")
        .fetch_one(&mut **tx).await?)
}

async fn change_settings(tx: &mut Tx<'_>, actor: &Actor, change: SettingsChange) -> Result<Value> {
    require(change.revision >= 0, "设置版本无效")?;
    sqlx::query("SELECT singleton FROM dm_settings WHERE singleton FOR UPDATE")
        .execute(&mut **tx)
        .await?;
    let previous = settings(tx).await?;
    let include_history = change
        .include_prior_history
        .unwrap_or(previous["include_prior_history"] == true);
    if previous["enabled"] == change.enabled && previous["include_prior_history"] == include_history
    {
        return Ok(previous);
    }
    if (change.enabled || change.include_prior_history.is_some())
        && previous["revision"] != change.revision
    {
        return Err(Error::Conflict);
    }
    sqlx::query("UPDATE dm_settings SET enabled=$1,include_prior_history=$2,revision=revision+1,changed_at=CASE WHEN enabled<>$1 THEN clock_timestamp() ELSE changed_at END,changed_by=CASE WHEN enabled<>$1 THEN $3 ELSE changed_by END WHERE singleton")
        .bind(change.enabled).bind(include_history).bind(actor.id).execute(&mut **tx).await?;
    let current = settings(tx).await?;
    audit(
        tx,
        actor,
        "dm.settings.update",
        SETTINGS_ID,
        json!({"before":previous,"after":current}),
    )
    .await?;
    Ok(current)
}

async fn authorize(tx: &mut Tx<'_>, actor: &Actor, school: Option<Uuid>) -> Result<()> {
    if let Some(school) = school {
        if actor.platform_admin {
            return Err(Error::Forbidden);
        }
        crate::schools::south::adapter::postgres::permissions::authorize(
            tx,
            actor,
            school,
            SCHOOL_PERMISSION,
        )
        .await?;
        let active: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN sessions s ON s.account_id=a.id WHERE a.id=$1 AND a.lifecycle_state='active' AND NOT a.platform_admin AND s.token_hash=$2 AND s.kind='admin_browser' AND linjian_session_valid(s))")
            .bind(actor.id).bind(&actor.session_hash).fetch_one(&mut **tx).await?;
        if !active {
            return Err(Error::Forbidden);
        }
    } else {
        sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR SHARE")
            .bind(actor.id)
            .execute(&mut **tx)
            .await?;
        platform(tx, actor, None).await?;
        if !is_moderator(tx, actor.id).await? {
            return Err(Error::Forbidden);
        }
    }
    Ok(())
}

async fn moderators(tx: &mut Tx<'_>, actor: &Actor, filter: ModeratorListQuery) -> Result<Value> {
    let search = filter.search.as_deref().unwrap_or_default().trim();
    require(search.chars().count() <= 100, "搜索内容过长")?;
    require(!search.contains('\0'), "搜索内容无效")?;
    let status = filter.status.as_deref().unwrap_or("all");
    let granted = match status {
        "all" => None,
        "granted" => Some(true),
        "ungranted" => Some(false),
        _ => return Err(Error::Invalid("授权状态筛选无效".into())),
    };
    let search: String = sqlx::query_scalar("SELECT lower($1::text)")
        .bind(search)
        .fetch_one(&mut **tx)
        .await?;
    let scope = json!(["platform_dm_moderators", status, search]).to_string();
    let query = Query {
        cursor: filter.cursor,
        ..Query::default()
    };
    let (after_name, after_id) = decode_cursor(&query, actor.id, &scope)?.unzip();
    let mut rows: Vec<(Uuid, String, String, bool, String)> =
        sqlx::query_as(include_str!("moderators.sql"))
            .bind(&search)
            .bind(granted)
            .bind(after_name)
            .bind(after_id)
            .fetch_all(&mut **tx)
            .await?;
    let next = if rows.len() > 20 {
        rows.truncate(20);
        rows.last()
            .map(|(id, _, _, _, name)| cursor(name, *id, actor.id, &scope))
    } else {
        None
    };
    let items: Vec<_> = rows
        .into_iter()
        .map(|(id, username, display_name, can_view, _)| {
            json!({"id": id, "username": username, "display_name": display_name, "can_view": can_view})
        })
        .collect();
    Ok(json!({"items": items, "next_cursor": next}))
}

async fn is_moderator(tx: &mut Tx<'_>, account: Uuid) -> Result<bool> {
    Ok(
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM dm_moderators WHERE account_id=$1)")
            .bind(account)
            .fetch_one(&mut **tx)
            .await?,
    )
}

async fn list(
    tx: &mut Tx<'_>,
    actor: &Actor,
    scope: Option<Uuid>,
    filter: ModerationQuery,
) -> Result<Value> {
    require(
        filter
            .kind
            .as_deref()
            .is_none_or(|kind| matches!(kind, "peer" | "official")),
        "会话类型无效",
    )?;
    require(
        filter
            .updated_from
            .zip(filter.updated_to)
            .is_none_or(|(from, to)| from <= to),
        "时间范围无效",
    )?;
    let keyword = filter
        .participant_keyword
        .as_deref()
        .map(str::trim)
        .filter(|keyword| !keyword.is_empty());
    if let Some(keyword) = keyword {
        require(keyword.chars().count() <= 100, "参与者搜索内容过长")?;
        require(!keyword.contains('\0'), "参与者搜索内容无效")?;
    }
    let key = json!([
        scope,
        filter.school_id,
        filter.account_id,
        filter.kind,
        filter.updated_from,
        filter.updated_to,
        keyword
    ])
    .to_string();
    let after = decode_cursor(
        &Query {
            cursor: filter.cursor,
            ..Default::default()
        },
        actor.id,
        &key,
    )?;
    let time = after
        .as_ref()
        .map(|(value, _)| {
            value
                .parse::<DateTime<Utc>>()
                .map_err(|_| Error::Invalid("分页时间无效".into()))
        })
        .transpose()?;
    let statement = concat!(
        "WITH scoped AS MATERIALIZED (
         SELECT c.id,c.kind,c.school_id,c.low_account_id,c.high_account_id,c.official_identity_id,c.updated_at
         FROM dm_conversations c
         WHERE ($1::uuid IS NULL OR (c.school_id=$1 AND c.kind='peer'))
           AND ($2::uuid IS NULL OR c.school_id=$2)
           AND ($3::uuid IS NULL OR $3 IN (c.low_account_id,c.high_account_id))
           AND ($4::text IS NULL OR c.kind=$4)
           AND ($5::timestamptz IS NULL OR c.updated_at>=$5)
           AND ($6::timestamptz IS NULL OR c.updated_at<=$6)
           AND ($7::timestamptz IS NULL OR (c.updated_at,c.id)<($7,$8))
           AND c.updated_at>=now()-interval '180 days'
         ORDER BY c.updated_at DESC,c.id DESC LIMIT CASE WHEN $9::text IS NULL THEN 21 END
         )
         SELECT c.id,c.updated_at,jsonb_build_object('id',c.id,'kind',c.kind,'school_id',c.school_id,
           'school_name',s.name,'low_account_id',c.low_account_id,'high_account_id',c.high_account_id,
           'updated_at',c.updated_at,'participants',identity.participants)
         FROM scoped c LEFT JOIN schools s ON s.id=c.school_id\n",
        include_str!("moderation-participants.sql"),
        "
         WHERE ($9::text IS NULL OR EXISTS (
           SELECT 1 FROM jsonb_array_elements(identity.participants) AS participant
           WHERE strpos(lower(participant->>'nickname'),lower($9))>0
         ))
         ORDER BY c.updated_at DESC,c.id DESC LIMIT 21"
    );
    let rows: Vec<(Uuid, DateTime<Utc>, Value)> = sqlx::query_as(statement)
        .bind(scope)
        .bind(filter.school_id)
        .bind(filter.account_id)
        .bind(&filter.kind)
        .bind(filter.updated_from)
        .bind(filter.updated_to)
        .bind(time)
        .bind(after.map(|(_, id)| id))
        .bind(keyword)
        .fetch_all(&mut **tx)
        .await?;
    let next =
        (rows.len() > 20).then(|| cursor(&rows[19].1.to_rfc3339(), rows[19].0, actor.id, &key));
    let items: Vec<_> = rows
        .into_iter()
        .take(20)
        .map(|(_, _, value)| value)
        .collect();
    Ok(json!({"items":items,"next_cursor":next}))
}

async fn view(
    tx: &mut Tx<'_>,
    actor: &Actor,
    scope: Option<Uuid>,
    id: Uuid,
    input: ModerationView,
) -> Result<Value> {
    require(input.before_seq.is_none_or(|seq| seq > 0), "消息序号无效")?;
    let (school, participants): (Option<Uuid>, Value) = sqlx::query_as(concat!(
        "SELECT c.school_id,identity.participants FROM dm_conversations c ",
        include_str!("moderation-participants.sql"),
        " WHERE c.id=$1 AND ($2::uuid IS NULL OR (c.school_id=$2 AND c.kind='peer')) AND c.updated_at>=now()-interval '180 days'"
    ))
        .bind(id).bind(scope).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    let scope_key = json!(scope);
    let (review_id, reason) = match (input.review_id, input.reason) {
        (None, Some(reason)) if input.before_seq.is_none() => {
            (Uuid::now_v7(), Some(text(&reason, 1, 500)?))
        }
        (Some(review_id), None) if input.before_seq.is_some() => {
            let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM audit_events WHERE action='dm.moderation.open' AND object_id=$1 AND actor_id=$2 AND detail->>'review_id'=$3 AND detail->'scope'=$4)")
                .bind(id).bind(actor.id).bind(review_id.to_string()).bind(&scope_key).fetch_one(&mut **tx).await?;
            if !exists {
                return Err(Error::Forbidden);
            }
            (review_id, None)
        }
        _ => return Err(Error::Invalid("请填写查阅事由或提供查阅记录".into())),
    };
    let mut messages: Vec<(i64, Value)> = sqlx::query_as(
        "SELECT m.seq,jsonb_build_object('id',m.id,'seq',m.seq,'sender_principal_id',m.sender_principal_id,'created_at',m.created_at,
          'text',CASE WHEN m.created_at>=now()-interval '180 days' AND a.lifecycle_state='active' AND (b.id IS NULL OR b.lifecycle_state='active') THEN m.text END)
         FROM dm_messages m JOIN dm_conversations c ON c.id=m.conversation_id
         JOIN accounts a ON a.id=c.low_account_id LEFT JOIN accounts b ON b.id=c.high_account_id
         CROSS JOIN dm_settings settings WHERE settings.singleton AND c.id=$1
           AND (settings.include_prior_history OR m.created_at>=settings.history_cutoff)
           AND ($2::bigint IS NULL OR m.seq<$2) ORDER BY m.seq DESC LIMIT 51",
    ).bind(id).bind(input.before_seq).fetch_all(&mut **tx).await?;
    let next = (messages.len() > 50).then(|| messages[49].0);
    messages.truncate(50);
    let action = if reason.is_some() {
        "dm.moderation.open"
    } else {
        "dm.moderation.page"
    };
    let detail = json!({"review_id":review_id,"scope":scope_key,"role":if scope.is_some(){"school_admin"}else{"platform_admin"},"reason":reason,"before_seq":input.before_seq,"result":"allowed"});
    crate::audit::south::adapter::postgres::record(
        tx,
        actor,
        school.unwrap_or_default(),
        action,
        id,
        detail,
    )
    .await?;
    let messages: Vec<_> = messages.into_iter().map(|(_, message)| message).collect();
    Ok(
        json!({"id":id,"review_id":review_id,"participants":participants,"messages":messages,"next_before_seq":next}),
    )
}

pub(super) async fn execute(
    repo: &Repository,
    actor: &Actor,
    operation: Operation,
) -> Result<Value> {
    let mut tx = repo.0.begin().await?;
    let result = match operation {
        Operation::Availability => {
            miniapp(&mut tx, actor).await?;
            sqlx::query_scalar("SELECT jsonb_build_object('enabled',enabled,'revision',revision) FROM dm_settings WHERE singleton").fetch_one(&mut *tx).await?
        }
        Operation::Settings => {
            platform(&mut tx, actor, None).await?;
            settings(&mut tx).await?
        }
        Operation::ChangeSettings(change) => {
            platform(&mut tx, actor, None).await?;
            change_settings(&mut tx, actor, change).await?
        }
        Operation::Moderators(filter) => {
            platform(&mut tx, actor, None).await?;
            moderators(&mut tx, actor, filter).await?
        }
        Operation::Moderator(account) => {
            platform(&mut tx, actor, None).await?;
            json!({"id":account,"can_view":is_moderator(&mut tx, account).await?})
        }
        Operation::SetModerator(account, grant) => {
            lock_accounts(&mut tx, vec![actor.id, account]).await?;
            platform(&mut tx, actor, None).await?;
            let was = is_moderator(&mut tx, account).await?;
            if was != grant.can_view {
                if grant.can_view {
                    let changed = sqlx::query("INSERT INTO dm_moderators(account_id) SELECT id FROM accounts WHERE id=$1 AND active AND lifecycle_state='active' AND platform_admin")
                        .bind(account).execute(&mut *tx).await?;
                    require(changed.rows_affected() == 1, "目标不是有效的平台管理员")?;
                } else {
                    sqlx::query("DELETE FROM dm_moderators WHERE account_id=$1")
                        .bind(account)
                        .execute(&mut *tx)
                        .await?;
                }
                audit(
                    &mut tx,
                    actor,
                    "dm.moderation.grant",
                    account,
                    json!({"before":was,"after":grant.can_view}),
                )
                .await?;
            }
            json!({"id":account,"can_view":grant.can_view})
        }
        Operation::ModerationList(scope, filter) => {
            authorize(&mut tx, actor, scope).await?;
            list(&mut tx, actor, scope, filter).await?
        }
        Operation::ModerationView(scope, id, input) => {
            authorize(&mut tx, actor, scope).await?;
            view(&mut tx, actor, scope, id, input).await?
        }
        _ => unreachable!("unsupported moderation operation"),
    };
    tx.commit().await?;
    Ok(result)
}
