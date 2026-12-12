use super::*;

pub(super) async fn channel_config(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    lock: bool,
) -> Result<TargetInput> {
    let config: Value = sqlx::query_scalar(if lock {
        "SELECT config FROM operation_entry_versions WHERE id=$1 AND state='approved' FOR SHARE"
    } else {
        "SELECT config FROM operation_entry_versions WHERE id=$1 AND state='approved'"
    })
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(Error::NotFound)?;
    decode(&config)
}

pub(super) async fn validate_schools(
    tx: &mut Transaction<'_, Postgres>,
    schools: &[Uuid],
) -> Result<()> {
    let unique: std::collections::HashSet<_> = schools.iter().collect();
    require(unique.len() == schools.len(), "学校范围不能重复")?;
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM schools WHERE id=ANY($1)")
        .bind(schools)
        .fetch_one(&mut **tx)
        .await?;
    require(count == schools.len() as i64, "学校范围不存在")
}

pub(super) async fn validate_target(
    tx: &mut Transaction<'_, Postgres>,
    config: &TargetInput,
    files: &crate::media::south::adapter::filesystem::Files,
) -> Result<()> {
    if let Some(schools) = &config.school_ids {
        validate_schools(tx, schools).await?;
    }
    if let ChannelAction::QrCode { asset_id } = config.action {
        super::super::check_qr(tx, files, None, asset_id).await?;
    }
    Ok(())
}

pub(super) async fn withdraw_versions(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    entry: Uuid,
) -> Result<()> {
    sqlx::query("WITH withdrawn AS (UPDATE operation_entry_versions SET state='withdrawn',revision=revision+1 WHERE entry_id=$1 AND state IN ('approved','pending','draft') RETURNING id) INSERT INTO operation_entry_reviews(id,version_id,actor_id,decision,reason) SELECT gen_random_uuid(),id,$2,'withdraw','入口动作修改，撤回旧版本' FROM withdrawn")
        .bind(entry).bind(actor.id).execute(&mut **tx).await?;
    Ok(())
}

pub(super) async fn decide(
    context: CommandContext<'_, '_>,
    id: Uuid,
    input: DecisionInput,
) -> Result<Value> {
    let CommandContext {
        tx,
        actor,
        scope,
        repository,
    } = context;
    actor.platform()?;
    require(scope.is_none(), "外部动作审核仅限平台")?;
    revision(tx, None, true).await?;
    let entry = get_manage(tx, None, "home-shortcuts", input.entry_id).await?;
    if entry["revision"] != input.entry_revision
        || entry["action"]["kind"] != "external"
        || entry["target_version_id"] != json!(id)
    {
        return Err(Error::Conflict);
    }
    let current=sqlx::query("SELECT state,revision,submitter_id FROM operation_entry_versions WHERE id=$1 AND entry_id=$2 FOR UPDATE").bind(id).bind(input.entry_id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    if current.get::<i64, _>("revision") != input.revision {
        return Err(Error::Conflict);
    }
    let state: String = current.get("state");
    let next = match input.decision.as_str() {
        "submit" if state == "draft" => "pending",
        "approve" | "reject" if state == "pending" => {
            require(
                current.get::<Option<Uuid>, _>("submitter_id") != Some(actor.id),
                "提交人与审核人必须不同",
            )?;
            if input.decision == "approve" {
                let config: Value =
                    sqlx::query_scalar("SELECT config FROM operation_entry_versions WHERE id=$1")
                        .bind(id)
                        .fetch_one(&mut **tx)
                        .await?;
                validate_target(tx, &decode::<TargetInput>(&config)?, &repository.1).await?;
                "approved"
            } else {
                "rejected"
            }
        }
        "withdraw" if matches!(state.as_str(), "approved" | "pending") => "withdrawn",
        _ => return Err(Error::Invalid("目标状态不允许此操作".into())),
    };
    sqlx::query("UPDATE operation_entry_versions SET state=$2,revision=revision+1,submitter_id=CASE WHEN $2='pending' THEN $3 ELSE submitter_id END WHERE id=$1").bind(id).bind(next).bind(actor.id).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO operation_entry_reviews(id,version_id,actor_id,decision,reason) VALUES($1,$2,$3,$4,$5)").bind(Uuid::now_v7()).bind(id).bind(actor.id).bind(input.decision).bind(input.reason).execute(&mut **tx).await?;
    sqlx::query("UPDATE operation_resources SET revision=revision+1 WHERE id=$1")
        .bind(input.entry_id)
        .execute(&mut **tx)
        .await?;
    bump(tx, None).await?;
    audit(
        tx,
        actor,
        None,
        "operation.entry.review",
        id,
        json!({"state":next}),
    )
    .await?;
    Ok(json!({"id":id,"state":next,"revision":input.revision+1}))
}
