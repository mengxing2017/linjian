use super::*;

pub(super) async fn channel_config(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    lock: bool,
) -> Result<TargetInput> {
    let config: Value = sqlx::query_scalar(if lock {
        "SELECT config FROM operation_target_versions WHERE id=$1 AND state='approved' FOR SHARE"
    } else {
        "SELECT config FROM operation_target_versions WHERE id=$1 AND state='approved'"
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
    validate_schools(tx, &config.school_ids).await?;
    let assets: std::collections::BTreeSet<_> = config
        .channels
        .iter()
        .filter_map(|channel| match channel.action {
            ChannelAction::QrCode { asset_id } => Some(asset_id),
            _ => None,
        })
        .collect();
    for asset in assets {
        super::super::check_qr(tx, files, None, asset).await?;
    }
    if let Some(partner) = config.partner_id {
        sqlx::query("SELECT id FROM operation_partners WHERE id=$1 AND active FOR SHARE")
            .bind(partner)
            .fetch_optional(&mut **tx)
            .await?
            .ok_or(Error::NotFound)?;
    }
    if let Some(cooperation) = config.cooperation_id {
        let partner: Uuid = sqlx::query_scalar(
            "SELECT partner_id FROM operation_cooperations WHERE id=$1 AND active FOR SHARE",
        )
        .bind(cooperation)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::NotFound)?;
        require(
            config.partner_id == Some(partner),
            "目标合作方与合作项目不一致",
        )?;
    }
    Ok(())
}

pub(super) async fn withdraw_linked(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    key: &str,
    id: Uuid,
) -> Result<()> {
    sqlx::query("WITH withdrawn AS (UPDATE operation_target_versions SET state='withdrawn',revision=revision+1 WHERE config->>$1=$2 AND state IN ('approved','pending','draft') RETURNING id) INSERT INTO operation_target_reviews(id,version_id,actor_id,decision,reason) SELECT gen_random_uuid(),id,$3,'withdraw','合作资料修改，须生成新版本重新审核' FROM withdrawn").bind(key).bind(id.to_string()).bind(actor.id).execute(&mut **tx).await?;
    Ok(())
}

pub(super) async fn sqlx_channel_code(
    tx: &mut Transaction<'_, Postgres>,
    row: &Value,
) -> Result<Option<String>> {
    let Some(id) = row["cooperation_id"]
        .as_str()
        .and_then(|value| value.parse::<Uuid>().ok())
    else {
        return Ok(None);
    };
    Ok(
        sqlx::query_scalar(
            "SELECT nullif(channel_code,'') FROM operation_cooperations WHERE id=$1",
        )
        .bind(id)
        .fetch_one(&mut **tx)
        .await?,
    )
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
    manage_auth(tx, actor, scope, "operation-service-targets", "update").await?;
    revision(tx, None, true).await?;
    let current=sqlx::query("SELECT state,revision,submitter_id,target_id FROM operation_target_versions WHERE id=$1 FOR UPDATE").bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    if current.get::<i64, _>("revision") != input.revision {
        return Err(Error::Conflict);
    }
    let target_id: Uuid = current.get("target_id");
    let target_revision: i64 =
        sqlx::query_scalar("SELECT revision FROM operation_service_targets WHERE id=$1 FOR UPDATE")
            .bind(target_id)
            .fetch_one(&mut **tx)
            .await?;
    if input.target_id.is_some_and(|value| value != target_id)
        || input
            .target_revision
            .is_some_and(|value| value != target_revision)
    {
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
                    sqlx::query_scalar("SELECT config FROM operation_target_versions WHERE id=$1")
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
    sqlx::query("UPDATE operation_target_versions SET state=$2,revision=revision+1,submitter_id=CASE WHEN $2='pending' THEN $3 ELSE submitter_id END WHERE id=$1").bind(id).bind(next).bind(actor.id).execute(&mut **tx).await?;
    sqlx::query("INSERT INTO operation_target_reviews(id,version_id,actor_id,decision,reason) VALUES($1,$2,$3,$4,$5)").bind(Uuid::now_v7()).bind(id).bind(actor.id).bind(input.decision).bind(input.reason).execute(&mut **tx).await?;
    sqlx::query("UPDATE operation_service_targets SET revision=revision+1 WHERE id=$1")
        .bind(target_id)
        .execute(&mut **tx)
        .await?;
    bump(tx, None).await?;
    audit(
        tx,
        actor,
        None,
        "operation.target.review",
        id,
        json!({"state":next}),
    )
    .await?;
    Ok(json!({"id":id,"state":next,"revision":input.revision+1}))
}
