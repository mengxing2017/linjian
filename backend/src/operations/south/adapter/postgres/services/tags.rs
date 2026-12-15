use super::*;

pub(super) async fn list(context: CommandContext<'_, '_>) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let statement = if scope.is_some() {
        auth_read(tx, actor, scope, "operation.report.read").await?;
        "SELECT jsonb_build_object('id',id,'name',name,'sort_order',sort_order) FROM operation_service_tags WHERE NOT archived ORDER BY sort_order,id"
    } else {
        manage_auth(tx, actor, None, false).await?;
        "SELECT to_jsonb(tag) FROM operation_service_tags tag ORDER BY archived,sort_order,id"
    };
    let items: Vec<Value> = sqlx::query_scalar(statement).fetch_all(&mut **tx).await?;
    Ok(json!({"id":"current","items":items}))
}

pub(super) async fn save(
    context: CommandContext<'_, '_>,
    id: Option<Uuid>,
    input: ServiceTagInput,
) -> Result<Value> {
    let CommandContext { tx, actor, .. } = context;
    manage_auth(tx, actor, None, true).await?;
    revision(tx, None, true).await?;
    let object = id.unwrap_or_else(Uuid::now_v7);
    let name = input.name.trim();
    let duplicate: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM operation_service_tags WHERE lower(name)=lower($1) AND id<>$2)",
    )
    .bind(name)
    .bind(object)
    .fetch_one(&mut **tx)
    .await?;
    require(!duplicate, "分类标签名称已存在")?;
    let result: Value = if id.is_some() {
        sqlx::query_scalar("UPDATE operation_service_tags tag SET name=$2,sort_order=$3,archived=$4,revision=revision+1 WHERE id=$1 AND revision=$5 RETURNING to_jsonb(tag)")
            .bind(object).bind(name).bind(input.sort_order).bind(input.archived).bind(input.revision)
            .fetch_optional(&mut **tx).await?.ok_or(Error::Conflict)?
    } else {
        sqlx::query_scalar("INSERT INTO operation_service_tags AS tag(id,name,sort_order,archived) VALUES($1,$2,$3,$4) RETURNING to_jsonb(tag)")
            .bind(object).bind(name).bind(input.sort_order).bind(input.archived)
            .fetch_one(&mut **tx).await?
    };
    bump(tx, None).await?;
    audit(
        tx,
        actor,
        None,
        "operation.service_tag.save",
        object,
        result.clone(),
    )
    .await?;
    Ok(result)
}
