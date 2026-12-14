use super::*;

pub(super) async fn list(context: CommandContext<'_, '_>) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    manage_auth(tx, actor, scope, "home-shortcuts", "read").await?;
    let items: Vec<Value> = sqlx::query_scalar(
        "SELECT to_jsonb(tag) FROM operation_service_tags tag ORDER BY archived,sort_order,id",
    )
    .fetch_all(&mut **tx)
    .await?;
    Ok(json!({"id":"current","items":items}))
}

pub(super) async fn save(
    context: CommandContext<'_, '_>,
    id: Option<Uuid>,
    input: ServiceTagInput,
) -> Result<Value> {
    let CommandContext { tx, actor, .. } = context;
    auth(tx, actor, None, &permission("update")).await?;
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
