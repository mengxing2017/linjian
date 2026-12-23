use super::*;

pub(super) async fn relationship(
    tx: &mut Tx<'_>,
    actor: &Actor,
    school: Uuid,
    target: Uuid,
) -> Result<Value> {
    if miniapp(tx, actor).await? != Some(school) {
        return Err(Error::NotFound);
    }
    let row: Option<Value> = sqlx::query_scalar(include_str!("../relationship.sql"))
        .bind(school)
        .bind(actor.id)
        .bind(target)
        .fetch_optional(&mut **tx)
        .await?;
    row.ok_or(Error::NotFound)
}

impl RelationshipsStore for Repository {
    async fn relationships(&self, actor: &Actor, command: RelationshipsCommand) -> Result<Value> {
        let write = matches!(command, RelationshipsCommand::Block(..));
        let mut tx = if write {
            self.0.begin().await?
        } else {
            read_transaction(self).await?
        };
        let enabled = enabled(&mut tx, write).await?;
        if let RelationshipsCommand::Block(_, target, _) = &command {
            lock_accounts(&mut tx, vec![actor.id, *target]).await?;
        }
        miniapp(&mut tx, actor).await?;
        if !enabled && write {
            return Err(Error::DirectMessage("direct_messages_disabled"));
        }
        let mut result = match command {
            RelationshipsCommand::Relationship(school, target) => {
                relationship(&mut tx, actor, school, target).await?
            }
            RelationshipsCommand::Relationships(school, query) => {
                let kind = query.kind.as_deref().unwrap_or("following");
                require(
                    ["following", "followers", "mutual"].contains(&kind),
                    "关系分类无效",
                )?;
                let epoch: i64 = sqlx::query_scalar(
                    "SELECT school_epoch FROM dm_account_state WHERE account_id=$1",
                )
                .bind(actor.id)
                .fetch_one(&mut *tx)
                .await?;
                let scope = format!(
                    "{school}:{epoch}:{kind}:{}",
                    query.search.as_deref().unwrap_or("")
                );
                let after = decode_cursor(&query, actor.id, &scope)?;
                let targets: Vec<(Uuid,String)> = sqlx::query_as("SELECT u.account_id,lower(u.nickname) FROM miniapp_users u JOIN accounts a ON a.id=u.account_id WHERE a.bound_school_id=$1 AND a.id<>$2 AND a.active AND a.lifecycle_state='active' AND ($3='followers' OR EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=$2 AND target_id=a.id)) AND ($3='following' OR EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=a.id AND target_id=$2)) AND strpos(lower(u.nickname),lower($4))>0 AND ($5::text IS NULL OR (lower(u.nickname),u.account_id)>($5,$6)) ORDER BY lower(u.nickname),u.account_id LIMIT 21")
                    .bind(school).bind(actor.id).bind(kind).bind(query.search.as_deref().unwrap_or("")).bind(after.as_ref().map(|after|after.0.as_str())).bind(after.as_ref().map(|after|after.1)).fetch_all(&mut *tx).await?;
                let more = targets.len() > 20;
                let mut next = None;
                let mut ids = vec![];
                for (target, name) in targets.into_iter().take(20) {
                    ids.push(target);
                    next = Some(cursor(&name, target, actor.id, &scope));
                }
                if miniapp(&mut tx, actor).await? != Some(school) {
                    return Err(Error::NotFound);
                }
                let sql = include_str!("../relationship.sql")
                    .replace("a.id=$3", "a.id=ANY($3)")
                    .replace(";", " ORDER BY lower(u.nickname),a.id");
                let items: Vec<Value> = sqlx::query_scalar(sqlx::AssertSqlSafe(sql))
                    .bind(school)
                    .bind(actor.id)
                    .bind(ids)
                    .fetch_all(&mut *tx)
                    .await?;
                json!({"items":items,"next_cursor":if more {next} else {None}})
            }
            RelationshipsCommand::Block(school, target, add) => {
                require(target != actor.id, "不能屏蔽自己")?;
                lock_pair(&mut tx, school, actor.id, target).await?;
                relationship(&mut tx, actor, school, target).await?;
                if add {
                    sqlx::query("INSERT INTO dm_blocks(school_id,blocker_id,blocked_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING").bind(school).bind(actor.id).bind(target).execute(&mut *tx).await?;
                } else {
                    sqlx::query("DELETE FROM dm_blocks WHERE school_id=$1 AND blocker_id=$2 AND blocked_id=$3").bind(school).bind(actor.id).bind(target).execute(&mut *tx).await?;
                }
                relationship(&mut tx, actor, school, target).await?
            }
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
