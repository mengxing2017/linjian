use super::*;

use super::relationships::relationship;

pub(super) async fn conversation(
    tx: &mut Tx<'_>,
    actor: &Actor,
    id: Uuid,
    admin: bool,
) -> Result<Value> {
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

#[derive(Clone, Copy)]
enum ConversationAccess {
    Member,
    OfficialContact,
    AgentManagement,
}

impl ConversationsStore for Repository {
    async fn conversations(&self, actor: &Actor, command: ConversationsCommand) -> Result<Value> {
        let availability = matches!(
            command,
            ConversationsCommand::Create(_)
                | ConversationsCommand::List(_)
                | ConversationsCommand::Messages(..)
                | ConversationsCommand::Send(..)
                | ConversationsCommand::Read(..)
                | ConversationsCommand::Preferences(..)
                | ConversationsCommand::Summary
                | ConversationsCommand::OfficialStart(_)
                | ConversationsCommand::OfficialSend(..)
        );
        let access = match command {
            ConversationsCommand::OfficialList(_)
            | ConversationsCommand::OfficialStart(_)
            | ConversationsCommand::OfficialMessages(..)
            | ConversationsCommand::OfficialSend(..)
            | ConversationsCommand::OfficialRead(..) => ConversationAccess::OfficialContact,
            ConversationsCommand::GetAgent(_) | ConversationsCommand::SetAgent(..) => {
                ConversationAccess::AgentManagement
            }
            _ => ConversationAccess::Member,
        };
        let admin = !matches!(access, ConversationAccess::Member);
        let write = !matches!(
            command,
            ConversationsCommand::List(_)
                | ConversationsCommand::Messages(..)
                | ConversationsCommand::Summary
                | ConversationsCommand::OfficialList(_)
                | ConversationsCommand::GetAgent(_)
        );
        let mut tx = if write {
            self.0.begin().await?
        } else {
            read_transaction(self).await?
        };
        let enabled = if availability {
            enabled(&mut tx, write).await?
        } else {
            true
        };
        let mut accounts = vec![actor.id];
        let conversation_id = match &command {
            ConversationsCommand::Messages(id, _)
            | ConversationsCommand::Send(id, _)
            | ConversationsCommand::Read(id, _)
            | ConversationsCommand::Preferences(id, _)
            | ConversationsCommand::OfficialMessages(id, _)
            | ConversationsCommand::OfficialSend(id, _)
            | ConversationsCommand::OfficialRead(id, _) => Some(*id),
            _ => None,
        };
        if let Some(id) = conversation_id
            && let Some(value) = sqlx::query_scalar::<_,Value>("SELECT to_jsonb(c) FROM dm_conversations c WHERE id=$1 AND (low_account_id=$2 OR high_account_id=$2 OR ($3 AND kind='official'))").bind(id).bind(actor.id).bind(admin).fetch_optional(&mut *tx).await? {
                accounts.push(uuid(&value,"low_account_id")?);
                if value["kind"] == "peer" { accounts.push(uuid(&value,"high_account_id")?); }
        }
        match &command {
            ConversationsCommand::Create(target) | ConversationsCommand::SetAgent(target, _) => {
                accounts.push(*target)
            }
            ConversationsCommand::OfficialStart(input) => accounts.push(input.target_account_id),
            _ => (),
        }
        if write {
            lock_accounts(&mut tx, accounts).await?;
        }
        match access {
            ConversationAccess::Member => {
                miniapp(&mut tx, actor).await?;
            }
            ConversationAccess::OfficialContact => platform(&mut tx, actor, Some(false)).await?,
            ConversationAccess::AgentManagement => platform(&mut tx, actor, None).await?,
        }
        if !enabled {
            match command {
                ConversationsCommand::List(_) => return Ok(json!({"items":[],"next_cursor":null})),
                ConversationsCommand::Summary => {
                    return Ok(
                        json!({"unread_count":0,"reminder_count":0,"version":"0".repeat(64)}),
                    );
                }
                _ => return Err(Error::DirectMessage("direct_messages_disabled")),
            }
        }
        if write && matches!(access, ConversationAccess::OfficialContact) {
            sqlx::query("SELECT id FROM dm_official_identities WHERE id=$1 FOR UPDATE")
                .bind(OFFICIAL)
                .execute(&mut *tx)
                .await?;
        }
        let result = match command {
            ConversationsCommand::Create(target) => {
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
            ConversationsCommand::List(query) | ConversationsCommand::OfficialList(query) => {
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
            ConversationsCommand::Messages(id,query) | ConversationsCommand::OfficialMessages(id,query) => {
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
            ConversationsCommand::Send(id,input) | ConversationsCommand::OfficialSend(id,input) => {
                let value=conversation(&mut tx,actor,id,admin).await?;
                if value["kind"]=="peer" {lock_pair(&mut tx,uuid(&value,"school_id")?,uuid(&value,"low_account_id")?,uuid(&value,"high_account_id")?).await?;}
                send(&mut tx,actor,&value,input,admin).await?
            },
            ConversationsCommand::Read(id,seq) | ConversationsCommand::OfficialRead(id,seq) => {
                conversation(&mut tx,actor,id,admin).await?;
                let exists:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM dm_messages WHERE conversation_id=$1 AND seq=$2)").bind(id).bind(seq).fetch_one(&mut *tx).await?;
                require(exists,"已读序号不属于当前会话")?;
                sqlx::query("UPDATE dm_participants SET last_read_seq=greatest(last_read_seq,$3) WHERE conversation_id=$1 AND principal_id=$2").bind(id).bind(if admin {OFFICIAL}else{actor.id}).bind(seq).execute(&mut *tx).await?;
                if admin {audit(&mut tx,actor,"dm.official.mark_read",id,json!({"through_seq":seq})).await?;}
                json!({"id":id})
            },
            ConversationsCommand::Preferences(id,muted) => {
                conversation(&mut tx,actor,id,false).await?;
                sqlx::query("UPDATE dm_participants SET muted=$3 WHERE conversation_id=$1 AND principal_id=$2").bind(id).bind(actor.id).bind(muted).execute(&mut *tx).await?;
                json!({"id":id,"muted":muted})
            },
            ConversationsCommand::Summary => {
                let (unread,reminder):(i64,i64)=sqlx::query_as("SELECT count(*),count(*) FILTER(WHERE NOT p.muted) FROM dm_messages m JOIN dm_conversations c ON c.id=m.conversation_id JOIN dm_participants p ON p.conversation_id=c.id AND p.principal_id=$1 WHERE linjian_dm_visible(c,$1) AND m.seq>p.last_read_seq AND m.sender_principal_id<>$1 AND m.text IS NOT NULL").bind(actor.id).fetch_one(&mut *tx).await?;
                let state:String=sqlx::query_scalar("SELECT coalesce(string_agg(concat(c.id,':',c.last_seq,':',p.last_read_seq,':',p.muted),',' ORDER BY c.id),'') FROM dm_conversations c JOIN dm_participants p ON p.conversation_id=c.id AND p.principal_id=$1 WHERE linjian_dm_visible(c,$1)").bind(actor.id).fetch_one(&mut *tx).await?;
                let version=format!("{:x}",Sha256::digest(format!("{}:{unread}:{reminder}:{state}",actor.id).as_bytes()));
                json!({"id":actor.id,"unread_count":unread,"reminder_count":reminder,"version":version})
            },
            ConversationsCommand::OfficialStart(input) => {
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
            ConversationsCommand::GetAgent(target) => {
                sqlx::query_scalar("SELECT jsonb_build_object('id',$1::uuid,'can_contact',coalesce((SELECT can_contact FROM dm_official_agents WHERE admin_account_id=$1),false),'can_review',coalesce((SELECT can_review FROM dm_official_agents WHERE admin_account_id=$1),false))").bind(target).fetch_one(&mut *tx).await?
            },
            ConversationsCommand::SetAgent(target,agent) => {
                let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM accounts WHERE id=$1 AND platform_admin AND active AND lifecycle_state='active')").bind(target).fetch_one(&mut *tx).await?;
                if !valid {return Err(Error::NotFound);}
                sqlx::query("INSERT INTO dm_official_agents VALUES($1,$2,$3) ON CONFLICT(admin_account_id) DO UPDATE SET can_contact=excluded.can_contact,can_review=excluded.can_review").bind(target).bind(agent.can_contact).bind(agent.can_review).execute(&mut *tx).await?;
                audit(&mut tx,actor,"dm.agent.update",target,json!({"can_contact":agent.can_contact,"can_review":agent.can_review})).await?;
                json!({"id":target,"can_contact":agent.can_contact,"can_review":agent.can_review})
            },
        };
        tx.commit().await?;
        Ok(result)
    }
}
