use crate::business::{Actor, Error, Result, require, text};
use crate::direct_messages::{domain::*, south::port::*};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

mod moderation;

#[derive(Clone)]
pub struct Repository(pub PgPool);
type Tx<'connection> = Transaction<'connection, Postgres>;

fn uuid(value: &Value, key: &str) -> Result<Uuid> {
    value[key]
        .as_str()
        .and_then(|value| value.parse().ok())
        .ok_or(Error::NotFound)
}
fn cursor(value: &str, id: Uuid, actor: Uuid, scope: &str) -> String {
    URL_SAFE_NO_PAD.encode(serde_json::to_vec(&(value, id, actor, scope)).unwrap())
}
fn decode_cursor(query: &Query, actor: Uuid, scope: &str) -> Result<Option<(String, Uuid)>> {
    query.validate()?;
    query
        .cursor
        .as_ref()
        .map(|value| {
            let invalid = || Error::Invalid("分页游标无效或已失效".into());
            require(value.len() < 2048, "分页游标过长")?;
            let bytes = URL_SAFE_NO_PAD.decode(value).map_err(|_| invalid())?;
            let (key, id, owner, saved): (String, Uuid, Uuid, String) =
                serde_json::from_slice(&bytes).map_err(|_| invalid())?;
            require(owner == actor && saved == scope, "分页游标不属于当前作用域")?;
            Ok((key, id))
        })
        .transpose()
}
async fn audit(
    tx: &mut Tx<'_>,
    actor: &Actor,
    action: &str,
    id: Uuid,
    detail: Value,
) -> Result<()> {
    crate::audit::south::adapter::postgres::record(tx, actor, Uuid::nil(), action, id, detail).await
}
async fn miniapp(tx: &mut Tx<'_>, actor: &Actor) -> Result<Option<Uuid>> {
    if actor.is_admin_browser() {
        return Err(Error::Forbidden);
    }
    let (school, status, _) =
        crate::miniapp_users::south::adapter::postgres::read_user(tx, actor.id).await?;
    if status != "normal" {
        return Err(Error::MiniappBanned);
    }
    crate::miniapp_users::south::adapter::postgres::guard_session(tx, actor).await?;
    Ok(school)
}
async fn platform(tx: &mut Tx<'_>, actor: &Actor, review: Option<bool>) -> Result<()> {
    actor.platform()?;
    let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN sessions s ON s.account_id=a.id WHERE a.id=$1 AND a.active AND a.lifecycle_state='active' AND a.platform_admin AND s.token_hash=$2 AND s.kind='admin_browser' AND linjian_session_valid(s))")
        .bind(actor.id).bind(&actor.session_hash).fetch_one(&mut **tx).await?;
    if !valid {
        return Err(Error::Forbidden);
    }
    if let Some(review) = review {
        let permitted: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM dm_official_agents WHERE admin_account_id=$1 AND CASE WHEN $2 THEN can_review ELSE can_contact END)")
            .bind(actor.id).bind(review).fetch_one(&mut **tx).await?;
        if !permitted {
            return Err(Error::Forbidden);
        }
    }
    Ok(())
}
async fn lock_accounts(tx: &mut Tx<'_>, mut ids: Vec<Uuid>) -> Result<()> {
    ids.sort();
    ids.dedup();
    for id in ids {
        sqlx::query("SELECT id FROM accounts WHERE id=$1 FOR UPDATE")
            .bind(id)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
async fn lock_pair(tx: &mut Tx<'_>, school: Uuid, first: Uuid, second: Uuid) -> Result<()> {
    crate::schools::south::adapter::postgres::profiles::share_active_school(tx, school).await?;
    let (low, high) = if first < second {
        (first, second)
    } else {
        (second, first)
    };
    sqlx::query("INSERT INTO dm_peer_guards VALUES($1,$2,$3) ON CONFLICT DO NOTHING")
        .bind(school)
        .bind(low)
        .bind(high)
        .execute(&mut **tx)
        .await?;
    sqlx::query("SELECT 1 FROM dm_peer_guards WHERE school_id=$1 AND low_account_id=$2 AND high_account_id=$3 FOR UPDATE").bind(school).bind(low).bind(high).execute(&mut **tx).await?;
    Ok(())
}
async fn relationship(tx: &mut Tx<'_>, actor: &Actor, school: Uuid, target: Uuid) -> Result<Value> {
    if miniapp(tx, actor).await? != Some(school) {
        return Err(Error::NotFound);
    }
    let row: Option<Value> = sqlx::query_scalar(include_str!("relationship.sql"))
        .bind(school)
        .bind(actor.id)
        .bind(target)
        .fetch_optional(&mut **tx)
        .await?;
    row.ok_or(Error::NotFound)
}
async fn conversation(tx: &mut Tx<'_>, actor: &Actor, id: Uuid, admin: bool) -> Result<Value> {
    let row: Option<Value> = if admin {
        sqlx::query_scalar("SELECT to_jsonb(c) FROM dm_conversations c JOIN accounts a ON a.id=c.low_account_id AND a.lifecycle_state='active' WHERE c.id=$1 AND c.kind='official'").bind(id).fetch_optional(&mut **tx).await?
    } else {
        sqlx::query_scalar(
            "SELECT to_jsonb(c) FROM dm_conversations c WHERE id=$1 AND linjian_dm_visible(c,$2)",
        )
        .bind(id)
        .bind(actor.id)
        .fetch_optional(&mut **tx)
        .await?
    };
    row.ok_or(Error::NotFound)
}
async fn sending_reason(tx: &mut Tx<'_>, actor: &Actor, value: &Value) -> Result<Option<String>> {
    if value["kind"] == "official" {
        let enabled: bool =
            sqlx::query_scalar("SELECT enabled FROM dm_official_identities WHERE id=$1")
                .bind(OFFICIAL)
                .fetch_one(&mut **tx)
                .await?;
        let normal: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_users u JOIN accounts a ON a.id=u.account_id WHERE a.id=$1 AND a.active AND a.lifecycle_state='active' AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal')").bind(uuid(value,"low_account_id")?).fetch_one(&mut **tx).await?;
        return Ok((!enabled || !normal).then(|| "messaging_unavailable".into()));
    }
    let target = if uuid(value, "low_account_id")? == actor.id {
        uuid(value, "high_account_id")?
    } else {
        uuid(value, "low_account_id")?
    };
    let relation = relationship(tx, actor, uuid(value, "school_id")?, target).await?;
    Ok(relation["message_disabled_reason"]
        .as_str()
        .map(str::to_owned))
}
async fn projection(tx: &mut Tx<'_>, actor: &Actor, value: &Value, admin: bool) -> Result<Value> {
    let id = uuid(value, "id")?;
    let principal = if admin { OFFICIAL } else { actor.id };
    let target = if value["kind"] == "official" {
        if admin {
            uuid(value, "low_account_id")?
        } else {
            OFFICIAL
        }
    } else if uuid(value, "low_account_id")? == actor.id {
        uuid(value, "high_account_id")?
    } else {
        uuid(value, "low_account_id")?
    };
    let mut result: Value = sqlx::query_scalar("SELECT jsonb_build_object('id',c.id,'kind',c.kind,'school_id',c.school_id,'target_account_id',$3::uuid,'nickname',CASE WHEN $3=$4 THEN '邻间管理号' ELSE (SELECT nickname FROM miniapp_users WHERE account_id=$3) END,'avatar_url',CASE WHEN $3=$4 THEN NULL ELSE (SELECT CASE WHEN avatar_asset_id IS NOT NULL THEN '/api/v1/miniapp/avatar-assets/'||avatar_asset_id WHEN default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/'||default_avatar_key ELSE NULL END FROM miniapp_users WHERE account_id=$3) END,'official',c.kind='official','last_seq',c.last_seq,'updated_at',c.updated_at,'muted',p.muted,'last_read_seq',p.last_read_seq,'unread_count',(SELECT count(*) FROM dm_messages m WHERE m.conversation_id=c.id AND m.seq>p.last_read_seq AND m.sender_principal_id<>p.principal_id AND m.text IS NOT NULL),'preview',(SELECT left(text,100) FROM dm_messages m WHERE m.conversation_id=c.id ORDER BY seq DESC LIMIT 1)) FROM dm_conversations c JOIN dm_participants p ON p.conversation_id=c.id AND p.principal_id=$2 WHERE c.id=$1")
        .bind(id).bind(principal).bind(target).bind(OFFICIAL).fetch_one(&mut **tx).await?;
    let reason = sending_reason(tx, actor, value).await?;
    result["can_message"] = json!(reason.is_none());
    result["message_disabled_reason"] = json!(reason);
    if value["kind"] == "peer" {
        let relation = relationship(tx, actor, uuid(value, "school_id")?, target).await?;
        result["is_mutual"] = relation["is_mutual"].clone();
        result["blocked_by_me"] = relation["blocked_by_me"].clone();
    }
    if admin {
        result["contact_reason"] = value["contact_reason"].clone();
        result["internal_basis"] = value["internal_basis"].clone();
        result["target_account_id"] = value["low_account_id"].clone();
        result["school_id"] = sqlx::query_scalar::<_, Option<Uuid>>(
            "SELECT bound_school_id FROM accounts WHERE id=$1",
        )
        .bind(uuid(value, "low_account_id")?)
        .fetch_one(&mut **tx)
        .await?
        .map(|id| json!(id))
        .unwrap_or(Value::Null);
    }
    Ok(result)
}
async fn message(tx: &mut Tx<'_>, id: Uuid, admin: bool) -> Result<Value> {
    let mut value: Value = sqlx::query_scalar("SELECT jsonb_build_object('id',id,'conversation_id',conversation_id,'seq',seq,'sender_principal_id',sender_principal_id,'text',text,'client_message_id',client_message_id,'created_at',created_at,'operator_account_id',operator_account_id) FROM dm_messages WHERE id=$1").bind(id).fetch_one(&mut **tx).await?;
    if !admin {
        value.as_object_mut().unwrap().remove("operator_account_id");
    }
    let view: MessageView = serde_json::from_value(value).map_err(|_| Error::Unavailable)?;
    serde_json::to_value(view).map_err(|_| Error::Unavailable)
}
async fn send(
    tx: &mut Tx<'_>,
    actor: &Actor,
    value: &Value,
    input: SendText,
    admin: bool,
) -> Result<Value> {
    let input = input.normalize()?;
    let id = uuid(value, "id")?;
    let principal = if admin { OFFICIAL } else { actor.id };
    let digest = format!("{:x}", Sha256::digest(input.text.as_bytes()));
    sqlx::query("SELECT id FROM dm_conversations WHERE id=$1 FOR UPDATE")
        .bind(id)
        .execute(&mut **tx)
        .await?;
    let existing: Option<(Uuid, String, bool)> = sqlx::query_as("SELECT id,text_digest,text IS NULL FROM dm_messages WHERE conversation_id=$1 AND sender_principal_id=$2 AND client_message_id=$3")
        .bind(id).bind(principal).bind(input.client_message_id).fetch_optional(&mut **tx).await?;
    if let Some((existing, saved, deleted)) = existing {
        if digest != saved {
            return Err(Error::DirectMessage("idempotency_conflict"));
        }
        if deleted {
            return Err(Error::DirectMessage("message_expired"));
        }
        let mut result = message(tx, existing, admin).await?;
        result["replayed"] = json!(true);
        return Ok(result);
    }
    if let Some(reason) = sending_reason(tx, actor, value).await? {
        return Err(Error::DirectMessage(
            if reason == "mutual_follow_required" {
                "mutual_follow_required"
            } else {
                "messaging_unavailable"
            },
        ));
    }
    let (minute, day): (i64,i64) = sqlx::query_as("SELECT count(*) FILTER(WHERE created_at>now()-interval '1 minute'),count(*) FROM dm_messages WHERE (sender_principal_id=$1 OR operator_account_id=$1) AND created_at>now()-interval '1 day'")
        .bind(actor.id).fetch_one(&mut **tx).await?;
    let pair:i64=sqlx::query_scalar("SELECT count(*) FROM dm_messages WHERE conversation_id=$1 AND created_at>now()-interval '1 minute'").bind(id).fetch_one(&mut **tx).await?;
    if minute >= 20 || day >= 500 || pair >= 10 {
        return Err(Error::DirectMessage("message_rate_limited"));
    }
    if admin {
        let shared: i64 = sqlx::query_scalar("SELECT count(*) FROM dm_messages WHERE sender_principal_id=$1 AND created_at>now()-interval '1 minute'").bind(OFFICIAL).fetch_one(&mut **tx).await?;
        if shared >= 100 {
            return Err(Error::DirectMessage("message_rate_limited"));
        }
    }
    let seq: i64 = sqlx::query_scalar("UPDATE dm_conversations SET last_seq=last_seq+1,updated_at=now() WHERE id=$1 RETURNING last_seq").bind(id).fetch_one(&mut **tx).await?;
    let message_id = Uuid::now_v7();
    sqlx::query("INSERT INTO dm_messages(id,conversation_id,seq,sender_principal_id,operator_account_id,client_message_id,text,text_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8)")
        .bind(message_id).bind(id).bind(seq).bind(principal).bind(admin.then_some(actor.id)).bind(input.client_message_id).bind(input.text).bind(digest).execute(&mut **tx).await?;
    if admin {
        audit(
            tx,
            actor,
            "dm.official.send",
            id,
            json!({"message_id":message_id,"seq":seq,"target_account_id":value["low_account_id"]}),
        )
        .await?;
    }
    let mut result = message(tx, message_id, admin).await?;
    result["replayed"] = json!(false);
    Ok(result)
}
async fn initialize(tx: &mut Tx<'_>, id: Uuid) -> Result<()> {
    sqlx::query("INSERT INTO dm_participants(conversation_id,principal_id) SELECT id,low_account_id FROM dm_conversations WHERE id=$1 UNION ALL SELECT id,coalesce(high_account_id,official_identity_id) FROM dm_conversations WHERE id=$1 ON CONFLICT DO NOTHING").bind(id).execute(&mut **tx).await?;
    Ok(())
}

enum Operation {
    Relationships(Uuid, Query),
    Relationship(Uuid, Uuid),
    Create(Uuid),
    List(Query),
    Messages(Uuid, Query),
    Send(Uuid, SendText),
    Read(Uuid, i64),
    Preferences(Uuid, bool),
    Summary,
    Block(Uuid, Uuid, bool),
    Report(Report),
    OfficialList(Query),
    OfficialStart(OfficialStart),
    OfficialMessages(Uuid, Query),
    OfficialSend(Uuid, SendText),
    OfficialRead(Uuid, i64),
    GetAgent(Uuid),
    SetAgent(Uuid, Agent),
    Reports,
    Evidence(Uuid),
    Resolve(Uuid, String),
    Availability,
    Settings,
    ChangeSettings(SettingsChange),
    Moderators(ModeratorListQuery),
    Moderator(Uuid),
    SetModerator(Uuid, ModeratorGrant),
    ModerationList(Option<Uuid>, ModerationQuery),
    ModerationView(Option<Uuid>, Uuid, ModerationView),
}

impl Repository {
    async fn execute(&self, actor: &Actor, operation: Operation) -> Result<Value> {
        if matches!(
            operation,
            Operation::Availability
                | Operation::Settings
                | Operation::ChangeSettings(_)
                | Operation::Moderators(_)
                | Operation::Moderator(_)
                | Operation::SetModerator(..)
                | Operation::ModerationList(..)
                | Operation::ModerationView(..)
        ) {
            return moderation::execute(self, actor, operation).await;
        }
        let availability = matches!(
            operation,
            Operation::Relationships(..)
                | Operation::Relationship(..)
                | Operation::Create(_)
                | Operation::List(_)
                | Operation::Messages(..)
                | Operation::Send(..)
                | Operation::Read(..)
                | Operation::Preferences(..)
                | Operation::Summary
                | Operation::Block(..)
                | Operation::Report(_)
                | Operation::OfficialStart(_)
                | Operation::OfficialSend(..)
        );
        let admin = matches!(
            operation,
            Operation::OfficialList(_)
                | Operation::OfficialStart(_)
                | Operation::OfficialMessages(..)
                | Operation::OfficialSend(..)
                | Operation::OfficialRead(..)
                | Operation::GetAgent(_)
                | Operation::SetAgent(..)
                | Operation::Reports
                | Operation::Evidence(_)
                | Operation::Resolve(..)
        );
        let review = matches!(
            operation,
            Operation::Reports | Operation::Evidence(_) | Operation::Resolve(..)
        );
        let authorization = !matches!(operation, Operation::GetAgent(_) | Operation::SetAgent(..));
        let write = !matches!(
            operation,
            Operation::Relationships(..)
                | Operation::Relationship(..)
                | Operation::List(_)
                | Operation::Messages(..)
                | Operation::Summary
                | Operation::OfficialList(_)
                | Operation::GetAgent(_)
        );
        let mut tx = self.0.begin().await?;
        if !write {
            sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
                .execute(&mut *tx)
                .await?;
        }
        let enabled = if availability {
            moderation::enabled(&mut tx, write).await?
        } else {
            true
        };
        let mut accounts = vec![actor.id];
        let conversation_id = match &operation {
            Operation::Messages(id, _)
            | Operation::Send(id, _)
            | Operation::Read(id, _)
            | Operation::Preferences(id, _)
            | Operation::OfficialMessages(id, _)
            | Operation::OfficialSend(id, _)
            | Operation::OfficialRead(id, _) => Some(*id),
            _ => None,
        };
        if let Some(id) = conversation_id
            && let Some(value) = sqlx::query_scalar::<_,Value>("SELECT to_jsonb(c) FROM dm_conversations c WHERE id=$1 AND (low_account_id=$2 OR high_account_id=$2 OR ($3 AND kind='official'))").bind(id).bind(actor.id).bind(admin).fetch_optional(&mut *tx).await? {
                accounts.push(uuid(&value,"low_account_id")?);
                if value["kind"] == "peer" { accounts.push(uuid(&value,"high_account_id")?); }
        }
        match &operation {
            Operation::Create(target)
            | Operation::Block(_, target, _)
            | Operation::SetAgent(target, _) => accounts.push(*target),
            Operation::OfficialStart(input) => accounts.push(input.target_account_id),
            _ => (),
        }
        if write {
            lock_accounts(&mut tx, accounts).await?;
        }
        if admin {
            platform(&mut tx, actor, authorization.then_some(review)).await?;
        } else {
            miniapp(&mut tx, actor).await?;
        }
        if !enabled {
            match operation {
                Operation::List(_) => return Ok(json!({"items":[],"next_cursor":null})),
                Operation::Summary => {
                    return Ok(
                        json!({"unread_count":0,"reminder_count":0,"version":"0".repeat(64)}),
                    );
                }
                Operation::Relationship(..) | Operation::Relationships(..) => (),
                _ => return Err(Error::DirectMessage("direct_messages_disabled")),
            }
        }
        if write && admin && !review && authorization {
            sqlx::query("SELECT id FROM dm_official_identities WHERE id=$1 FOR UPDATE")
                .bind(OFFICIAL)
                .execute(&mut *tx)
                .await?;
        }
        if let Operation::Evidence(id) | Operation::Resolve(id, _) = &operation {
            let id = *id;
            let evidence:Option<Value>=sqlx::query_scalar("SELECT to_jsonb(r) FROM dm_reports r WHERE id=$1 AND reporter_id<>$2 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(evidence) e WHERE e->>'operator_account_id'=$2::text) FOR UPDATE")
                .bind(id).bind(actor.id).fetch_optional(&mut *tx).await?;
            let mut evidence = evidence.ok_or(Error::NotFound)?;
            if let Operation::Resolve(_, resolution) = operation {
                let resolution = text(&resolution, 1, 1000)?;
                sqlx::query("UPDATE dm_reports SET status='closed',closed_at=coalesce(closed_at,now()),resolution=$2 WHERE id=$1").bind(id).bind(resolution).execute(&mut *tx).await?;
                audit(&mut tx, actor, "dm.report.resolve", id, json!({})).await?;
                evidence = json!({"id":id,"status":"closed"});
            } else {
                audit(&mut tx, actor, "dm.report.evidence", id, json!({})).await?;
            }
            tx.commit().await?;
            return Ok(evidence);
        }
        let mut result = match operation {
            Operation::Relationship(school,target) => relationship(&mut tx,actor,school,target).await?,
            Operation::Relationships(school,query) => {
                let kind = query.kind.as_deref().unwrap_or("following");
                require(["following","followers","mutual"].contains(&kind),"关系分类无效")?;
                let epoch: i64 = sqlx::query_scalar("SELECT school_epoch FROM dm_account_state WHERE account_id=$1").bind(actor.id).fetch_one(&mut *tx).await?;
                let scope = format!("{school}:{epoch}:{kind}:{}",query.search.as_deref().unwrap_or(""));
                let after = decode_cursor(&query,actor.id,&scope)?;
                let targets: Vec<(Uuid,String)> = sqlx::query_as("SELECT u.account_id,lower(u.nickname) FROM miniapp_users u JOIN accounts a ON a.id=u.account_id WHERE a.bound_school_id=$1 AND a.id<>$2 AND a.active AND a.lifecycle_state='active' AND ($3='followers' OR EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=$2 AND target_id=a.id)) AND ($3='following' OR EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=a.id AND target_id=$2)) AND strpos(lower(u.nickname),lower($4))>0 AND ($5::text IS NULL OR (lower(u.nickname),u.account_id)>($5,$6)) ORDER BY lower(u.nickname),u.account_id LIMIT 21")
                    .bind(school).bind(actor.id).bind(kind).bind(query.search.as_deref().unwrap_or("")).bind(after.as_ref().map(|after|after.0.as_str())).bind(after.as_ref().map(|after|after.1)).fetch_all(&mut *tx).await?;
                let more = targets.len()>20;
                let mut next = None;
                let mut ids=vec![];
                for (target,name) in targets.into_iter().take(20) {
                    ids.push(target); next=Some(cursor(&name,target,actor.id,&scope));
                }
                if miniapp(&mut tx,actor).await?!=Some(school) { return Err(Error::NotFound); }
                let sql=include_str!("relationship.sql").replace("a.id=$3", "a.id=ANY($3)").replace(";", " ORDER BY lower(u.nickname),a.id");
                let items:Vec<Value>=sqlx::query_scalar(sqlx::AssertSqlSafe(sql)).bind(school).bind(actor.id).bind(ids).fetch_all(&mut *tx).await?;
                json!({"items":items,"next_cursor":if more {next} else {None}})
            },
            Operation::Create(target) => {
                require(target!=actor.id,"不能向自己发送私信")?;
                let school = miniapp(&mut tx,actor).await?.ok_or(Error::NotFound)?;
                lock_pair(&mut tx,school,actor.id,target).await?;
                let relation=relationship(&mut tx,actor,school,target).await?;
                if relation["can_message"]!=true { return Err(Error::DirectMessage(if relation["message_disabled_reason"]=="mutual_follow_required" {"mutual_follow_required"} else {"messaging_unavailable"})); }
                let (low,high)=if actor.id<target {(actor.id,target)} else {(target,actor.id)};
                let existing: Option<Uuid>=sqlx::query_scalar("SELECT c.id FROM dm_conversations c JOIN dm_account_state a ON a.account_id=c.low_account_id JOIN dm_account_state b ON b.account_id=c.high_account_id WHERE c.school_id=$1 AND c.low_account_id=$2 AND c.high_account_id=$3 AND c.low_epoch=a.school_epoch AND c.high_epoch=b.school_epoch").bind(school).bind(low).bind(high).fetch_optional(&mut *tx).await?;
                let id=if let Some(id)=existing {id} else {
                    let count:i64=sqlx::query_scalar("SELECT count(*) FROM dm_conversations WHERE kind='peer' AND created_by=$1 AND created_at>now()-interval '1 day'").bind(actor.id).fetch_one(&mut *tx).await?;
                    if count>=20 {return Err(Error::DirectMessage("message_rate_limited"));}
                    let id=Uuid::now_v7();
                    sqlx::query("INSERT INTO dm_conversations(id,kind,school_id,low_account_id,high_account_id,low_epoch,high_epoch,created_by) SELECT $1,'peer',$2,$3,$4,a.school_epoch,b.school_epoch,$5 FROM dm_account_state a,dm_account_state b WHERE a.account_id=$3 AND b.account_id=$4").bind(id).bind(school).bind(low).bind(high).bind(actor.id).execute(&mut *tx).await?;
                    initialize(&mut tx,id).await?; id
                };
                let value=conversation(&mut tx,actor,id,false).await?;
                projection(&mut tx,actor,&value,false).await?
            },
            Operation::List(query) | Operation::OfficialList(query) => {
                let school=actor.bound_school_id;
                let epoch: i64=sqlx::query_scalar("SELECT school_epoch FROM dm_account_state WHERE account_id=$1").bind(actor.id).fetch_one(&mut *tx).await?;
                let scope=format!("conversations:{school:?}:{epoch}:{admin}:{}:{}",query.search.as_deref().unwrap_or(""),query.unanswered.unwrap_or(false));
                let after=decode_cursor(&query,actor.id,&scope)?;
                if let Some((key,_))=&after { chrono::DateTime::parse_from_rfc3339(key).map_err(|_|Error::Invalid("分页游标无效".into()))?; }
                let rows:Vec<Value>=sqlx::query_scalar("SELECT to_jsonb(c) FROM dm_conversations c WHERE (($2 AND c.kind='official') OR (NOT $2 AND linjian_dm_visible(c,$1))) AND (NOT $2 OR EXISTS(SELECT 1 FROM miniapp_users u JOIN accounts a ON a.id=u.account_id AND a.lifecycle_state='active' WHERE u.account_id=c.low_account_id AND (strpos(lower(u.nickname),lower($5))>0 OR u.account_id::text=$5))) AND (NOT $6 OR EXISTS(SELECT 1 FROM dm_messages m WHERE m.conversation_id=c.id AND m.seq=c.last_seq AND m.sender_principal_id<>$7)) AND ($3::text IS NULL OR (c.updated_at,c.id)<($3::timestamptz,$4)) ORDER BY c.updated_at DESC,c.id DESC LIMIT 21")
                    .bind(actor.id).bind(admin).bind(after.as_ref().map(|after|after.0.as_str())).bind(after.as_ref().map(|after|after.1)).bind(query.search.as_deref().unwrap_or("")).bind(admin && query.unanswered.unwrap_or(false)).bind(OFFICIAL).fetch_all(&mut *tx).await?;
                let more=rows.len()>20; let mut items=vec![]; let mut next=None;
                for value in rows.into_iter().take(20) {
                    let id=uuid(&value,"id")?;
                    next=Some(cursor(value["updated_at"].as_str().ok_or(Error::Unavailable)?,id,actor.id,&scope));
                    let mut item=projection(&mut tx,actor,&value,admin).await?;
                    if admin {item.as_object_mut().unwrap().remove("preview");item.as_object_mut().unwrap().remove("internal_basis");}
                    items.push(item);
                }
                json!({"items":items,"next_cursor":if more {next} else {None}})
            },
            Operation::Messages(id,query) | Operation::OfficialMessages(id,query) => {
                query.validate()?;
                let value=conversation(&mut tx,actor,id,admin).await?;
                let ascending=query.after.is_some();
                let ids:Vec<Uuid>=sqlx::query_scalar(sqlx::AssertSqlSafe(format!("SELECT id FROM dm_messages WHERE conversation_id=$1 AND ($2::bigint IS NULL OR seq<$2) AND ($3::bigint IS NULL OR seq>$3) ORDER BY seq {} LIMIT 31",if ascending {"ASC"} else {"DESC"})))
                    .bind(id).bind(query.before).bind(query.after).fetch_all(&mut *tx).await?;
                let more=ids.len()>30; let mut items=vec![];
                for id in ids.into_iter().take(30) {items.push(message(&mut tx,id,admin).await?);}
                if !ascending {items.reverse();}
                if admin {audit(&mut tx,actor,"dm.official.read",id,json!({"after_seq":query.after,"before_seq":query.before})).await?;}
                json!({"conversation":projection(&mut tx,actor,&value,admin).await?,"items":items,"has_more":more})
            },
            Operation::Send(id,input) | Operation::OfficialSend(id,input) => {
                let value=conversation(&mut tx,actor,id,admin).await?;
                if value["kind"]=="peer" {lock_pair(&mut tx,uuid(&value,"school_id")?,uuid(&value,"low_account_id")?,uuid(&value,"high_account_id")?).await?;}
                send(&mut tx,actor,&value,input,admin).await?
            },
            Operation::Read(id,seq) | Operation::OfficialRead(id,seq) => {
                conversation(&mut tx,actor,id,admin).await?;
                let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM dm_messages WHERE conversation_id=$1 AND seq=$2)").bind(id).bind(seq).fetch_one(&mut *tx).await?;
                require(exists,"已读序号不属于当前会话")?;
                sqlx::query("UPDATE dm_participants SET last_read_seq=greatest(last_read_seq,$3) WHERE conversation_id=$1 AND principal_id=$2").bind(id).bind(if admin {OFFICIAL}else{actor.id}).bind(seq).execute(&mut *tx).await?;
                if admin {audit(&mut tx,actor,"dm.official.mark_read",id,json!({"through_seq":seq})).await?;}
                json!({"id":id})
            },
            Operation::Preferences(id,muted) => {
                conversation(&mut tx,actor,id,false).await?;
                sqlx::query("UPDATE dm_participants SET muted=$3 WHERE conversation_id=$1 AND principal_id=$2").bind(id).bind(actor.id).bind(muted).execute(&mut *tx).await?;
                json!({"id":id,"muted":muted})
            },
            Operation::Summary => {
                let (unread,reminder):(i64,i64)=sqlx::query_as("SELECT count(*),count(*) FILTER(WHERE NOT p.muted) FROM dm_messages m JOIN dm_conversations c ON c.id=m.conversation_id JOIN dm_participants p ON p.conversation_id=c.id AND p.principal_id=$1 WHERE linjian_dm_visible(c,$1) AND m.seq>p.last_read_seq AND m.sender_principal_id<>$1 AND m.text IS NOT NULL").bind(actor.id).fetch_one(&mut *tx).await?;
                let state:String=sqlx::query_scalar("SELECT coalesce(string_agg(concat(c.id,':',c.last_seq,':',p.last_read_seq,':',p.muted),',' ORDER BY c.id),'') FROM dm_conversations c JOIN dm_participants p ON p.conversation_id=c.id AND p.principal_id=$1 WHERE linjian_dm_visible(c,$1)").bind(actor.id).fetch_one(&mut *tx).await?;
                let version=format!("{:x}",Sha256::digest(format!("{}:{unread}:{reminder}:{state}",actor.id).as_bytes()));
                json!({"id":actor.id,"unread_count":unread,"reminder_count":reminder,"version":version})
            },
            Operation::Block(school,target,add) => {
                require(target!=actor.id,"不能屏蔽自己")?;
                lock_pair(&mut tx,school,actor.id,target).await?;
                relationship(&mut tx,actor,school,target).await?;
                if add {sqlx::query("INSERT INTO dm_blocks(school_id,blocker_id,blocked_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING").bind(school).bind(actor.id).bind(target).execute(&mut *tx).await?;}
                else {sqlx::query("DELETE FROM dm_blocks WHERE school_id=$1 AND blocker_id=$2 AND blocked_id=$3").bind(school).bind(actor.id).bind(target).execute(&mut *tx).await?;}
                relationship(&mut tx,actor,school,target).await?
            },
            Operation::Report(input) => {
                let reason=text(&input.reason,1,500)?;
                let selected:Option<(Uuid,i64,Uuid)>=sqlx::query_as("SELECT conversation_id,seq,sender_principal_id FROM dm_messages WHERE id=$1 AND text IS NOT NULL").bind(input.message_id).fetch_optional(&mut *tx).await?;
                let (id,seq,sender)=selected.ok_or(Error::NotFound)?;
                if sender==actor.id {return Err(Error::NotFound);}
                conversation(&mut tx,actor,id,false).await?;
                let count:i64=sqlx::query_scalar("SELECT count(*) FROM dm_reports WHERE reporter_id=$1 AND created_at>now()-interval '1 day'").bind(actor.id).fetch_one(&mut *tx).await?;
                if count>=20 {return Err(Error::DirectMessage("message_rate_limited"));}
                let evidence:Value=sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'seq',seq,'sender_principal_id',sender_principal_id,'text',text,'operator_account_id',operator_account_id,'created_at',created_at) ORDER BY seq),'[]'::jsonb) FROM dm_messages WHERE conversation_id=$1 AND seq BETWEEN $2-2 AND $2+2 AND text IS NOT NULL").bind(id).bind(seq).fetch_one(&mut *tx).await?;
                let (report,status):(Uuid,String)=sqlx::query_as("INSERT INTO dm_reports(id,reporter_id,conversation_id,message_id,reason,evidence) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(reporter_id,message_id) DO UPDATE SET reporter_id=excluded.reporter_id RETURNING id,status").bind(Uuid::now_v7()).bind(actor.id).bind(id).bind(input.message_id).bind(reason).bind(evidence).fetch_one(&mut *tx).await?;
                audit(&mut tx,actor,"dm.report",report,json!({"message_id":input.message_id})).await?;
                json!({"id":report,"status":status})
            },
            Operation::OfficialStart(input) => {
                let reason=text(&input.contact_reason,1,100)?;
                require(["complaint","content","account"].contains(&reason.as_str()),"联系事由无效")?;
                let basis=text(&input.internal_basis,1,1000)?;
                let target=input.target_account_id;
                let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=$1 AND a.active AND a.lifecycle_state='active' AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal')").bind(target).fetch_one(&mut *tx).await?;
                if !valid {return Err(Error::NotFound);}
                let existing:Option<Uuid>=sqlx::query_scalar("SELECT id FROM dm_conversations WHERE official_identity_id=$1 AND low_account_id=$2").bind(OFFICIAL).bind(target).fetch_optional(&mut *tx).await?;
                let id=if let Some(id)=existing {id} else {
                    let count:i64=sqlx::query_scalar("SELECT count(*) FROM dm_conversations WHERE kind='official' AND created_by=$1 AND created_at>now()-interval '1 day'").bind(actor.id).fetch_one(&mut *tx).await?;
                    if count>=50 {return Err(Error::DirectMessage("message_rate_limited"));}
                    let id=Uuid::now_v7();
                    sqlx::query("INSERT INTO dm_conversations(id,kind,low_account_id,official_identity_id,created_by,contact_reason,internal_basis) VALUES($1,'official',$2,$3,$4,$5,$6)").bind(id).bind(target).bind(OFFICIAL).bind(actor.id).bind(&reason).bind(&basis).execute(&mut *tx).await?;
                    initialize(&mut tx,id).await?;
                    audit(&mut tx,actor,"dm.official.start",id,json!({"target_account_id":target,"contact_reason":reason,"internal_basis":basis})).await?;
                    id
                };
                let value=conversation(&mut tx,actor,id,true).await?;
                let result=send(&mut tx,actor,&value,SendText{text:input.text,client_message_id:input.client_message_id},true).await?;
                json!({"id":id,"message":result})
            },
            Operation::GetAgent(target) => {
                sqlx::query_scalar("SELECT jsonb_build_object('id',$1::uuid,'can_contact',coalesce((SELECT can_contact FROM dm_official_agents WHERE admin_account_id=$1),false),'can_review',coalesce((SELECT can_review FROM dm_official_agents WHERE admin_account_id=$1),false))").bind(target).fetch_one(&mut *tx).await?
            },
            Operation::SetAgent(target,agent) => {
                let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts WHERE id=$1 AND platform_admin AND active AND lifecycle_state='active')").bind(target).fetch_one(&mut *tx).await?;
                if !valid {return Err(Error::NotFound);}
                sqlx::query("INSERT INTO dm_official_agents VALUES($1,$2,$3) ON CONFLICT(admin_account_id) DO UPDATE SET can_contact=excluded.can_contact,can_review=excluded.can_review").bind(target).bind(agent.can_contact).bind(agent.can_review).execute(&mut *tx).await?;
                audit(&mut tx,actor,"dm.agent.update",target,json!({"can_contact":agent.can_contact,"can_review":agent.can_review})).await?;
                json!({"id":target,"can_contact":agent.can_contact,"can_review":agent.can_review})
            },
            Operation::Reports => {
                let items:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',r.id,'reason',r.reason,'status',r.status,'created_at',r.created_at) FROM dm_reports r WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.evidence) e WHERE e->>'operator_account_id'=$1::text) ORDER BY created_at DESC LIMIT 100").bind(actor.id).fetch_all(&mut *tx).await?;
                json!({"items":items})
            },
            Operation::Evidence(id) | Operation::Resolve(id,_) => {
                unreachable!("handled before dispatch: {id}")
            },
            _ => unreachable!("handled by moderation dispatch"),
        };
        if !enabled {
            if let Some(items) = result.get_mut("items").and_then(Value::as_array_mut) {
                for relationship in items {
                    relationship["can_message"] = json!(false);
                    relationship["message_disabled_reason"] = json!("direct_messages_disabled");
                }
            } else {
                result["can_message"] = json!(false);
                result["message_disabled_reason"] = json!("direct_messages_disabled");
            }
        }
        tx.commit().await?;
        Ok(result)
    }
}

impl RetentionStore for Repository {
    async fn cleanup(&self) -> Result<()> {
        let mut tx = self.0.begin().await?;
        sqlx::query("UPDATE dm_messages SET text=NULL WHERE id IN(SELECT m.id FROM dm_messages m JOIN dm_conversations c ON c.id=m.conversation_id JOIN accounts a ON a.id=c.low_account_id LEFT JOIN accounts b ON b.id=c.high_account_id WHERE m.text IS NOT NULL AND (m.created_at<now()-interval '180 days' OR a.lifecycle_state<>'active' OR (b.id IS NOT NULL AND b.lifecycle_state<>'active')) LIMIT 1000 FOR UPDATE OF m SKIP LOCKED)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM dm_reports WHERE id IN(SELECT id FROM dm_reports WHERE closed_at<now()-interval '90 days' LIMIT 1000)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM dm_conversations WHERE id IN(SELECT id FROM dm_conversations WHERE updated_at<now()-interval '180 days' LIMIT 100)").execute(&mut *tx).await?;
        sqlx::query("DELETE FROM audit_events WHERE id IN(SELECT id FROM audit_events WHERE action LIKE 'dm.%' AND created_at<now()-interval '365 days' LIMIT 1000)").execute(&mut *tx).await?;
        tx.commit().await?;
        Ok(())
    }
}

impl ConversationsStore for Repository {
    async fn conversations(&self, actor: &Actor, command: ConversationsCommand) -> Result<Value> {
        let operation = match command {
            ConversationsCommand::Create(first) => Operation::Create(first),
            ConversationsCommand::List(first) => Operation::List(first),
            ConversationsCommand::Messages(first, second) => Operation::Messages(first, second),
            ConversationsCommand::Send(first, second) => Operation::Send(first, second),
            ConversationsCommand::Read(first, second) => Operation::Read(first, second),
            ConversationsCommand::Preferences(first, second) => {
                Operation::Preferences(first, second)
            }
            ConversationsCommand::Summary => Operation::Summary,
            ConversationsCommand::OfficialList(first) => Operation::OfficialList(first),
            ConversationsCommand::OfficialStart(first) => Operation::OfficialStart(first),
            ConversationsCommand::OfficialMessages(first, second) => {
                Operation::OfficialMessages(first, second)
            }
            ConversationsCommand::OfficialSend(first, second) => {
                Operation::OfficialSend(first, second)
            }
            ConversationsCommand::OfficialRead(first, second) => {
                Operation::OfficialRead(first, second)
            }
            ConversationsCommand::GetAgent(first) => Operation::GetAgent(first),
            ConversationsCommand::SetAgent(first, second) => Operation::SetAgent(first, second),
        };
        self.execute(actor, operation).await
    }
}

impl RelationshipsStore for Repository {
    async fn relationships(&self, actor: &Actor, command: RelationshipsCommand) -> Result<Value> {
        let operation = match command {
            RelationshipsCommand::Relationships(first, second) => {
                Operation::Relationships(first, second)
            }
            RelationshipsCommand::Relationship(first, second) => {
                Operation::Relationship(first, second)
            }
            RelationshipsCommand::Block(first, second, third) => {
                Operation::Block(first, second, third)
            }
        };
        self.execute(actor, operation).await
    }
}

impl ReportsStore for Repository {
    async fn reports(&self, actor: &Actor, command: ReportsCommand) -> Result<Value> {
        let operation = match command {
            ReportsCommand::Report(first) => Operation::Report(first),
            ReportsCommand::Reports => Operation::Reports,
            ReportsCommand::Evidence(first) => Operation::Evidence(first),
            ReportsCommand::Resolve(first, second) => Operation::Resolve(first, second),
        };
        self.execute(actor, operation).await
    }
}

impl SettingsStore for Repository {
    async fn settings(&self, actor: &Actor, command: SettingsCommand) -> Result<Value> {
        let operation = match command {
            SettingsCommand::Availability => Operation::Availability,
            SettingsCommand::Settings => Operation::Settings,
            SettingsCommand::ChangeSettings(first) => Operation::ChangeSettings(first),
        };
        self.execute(actor, operation).await
    }
}

impl ModeratorAccessStore for Repository {
    async fn moderator_access(
        &self,
        actor: &Actor,
        command: ModeratorAccessCommand,
    ) -> Result<Value> {
        let operation = match command {
            ModeratorAccessCommand::Moderators(first) => Operation::Moderators(first),
            ModeratorAccessCommand::Moderator(first) => Operation::Moderator(first),
            ModeratorAccessCommand::SetModerator(first, second) => {
                Operation::SetModerator(first, second)
            }
            ModeratorAccessCommand::ModerationList(first, second) => {
                Operation::ModerationList(first, second)
            }
            ModeratorAccessCommand::ModerationView(first, second, third) => {
                Operation::ModerationView(first, second, third)
            }
        };
        self.execute(actor, operation).await
    }
}
