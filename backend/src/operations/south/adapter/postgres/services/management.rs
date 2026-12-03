use super::*;

pub(super) async fn get_manage(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
    entity: &str,
    id: Uuid,
) -> Result<Value> {
    let name = table(entity)?;
    if entity == "operation-service-targets" {
        return sqlx::query_scalar("SELECT to_jsonb(t)||jsonb_build_object('versions',(SELECT coalesce(jsonb_agg(to_jsonb(v)||jsonb_build_object('reviews',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at,r.id),'[]') FROM operation_target_reviews r WHERE r.version_id=v.id)) ORDER BY v.created_at DESC,v.id DESC),'[]') FROM operation_target_versions v WHERE v.target_id=t.id)) FROM operation_service_targets t WHERE t.id=$1").bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound);
    }
    let predicate = if entity == "home-shortcuts" {
        " AND school_id IS NOT DISTINCT FROM $2 AND kind='shortcut' AND deleted_at IS NULL"
    } else if entity == "operation-service-categories" {
        " AND school_id IS NOT DISTINCT FROM $2"
    } else {
        " AND $2::uuid IS NULL"
    };
    sqlx::query_scalar(&format!(
        "SELECT to_jsonb(t) FROM {name} t WHERE id=$1{predicate}"
    ))
    .bind(id)
    .bind(scope)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(Error::NotFound)
}

pub(super) async fn options(context: CommandContext<'_, '_>) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    auth(tx, actor, scope, "operation.shortcut.read").await?;
    let targets:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',config->>'name','provider',config->>'provider','channels',(SELECT jsonb_agg(jsonb_build_object('key',c->>'key','label',c->>'label')) FROM jsonb_array_elements(config->'channels') c)) FROM operation_target_versions WHERE state='approved' AND ($1::uuid IS NULL OR coalesce(config->'school_ids','[]')='[]'::jsonb OR config->'school_ids' @> to_jsonb(ARRAY[$1])) ORDER BY id").bind(scope).fetch_all(&mut **tx).await?;
    let categories:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name) FROM operation_service_categories WHERE active AND (school_id IS NULL OR school_id=$1) ORDER BY sort_order DESC,id").bind(scope).fetch_all(&mut **tx).await?;
    let cooperations:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',c.id,'name',c.name,'disclosure',c.disclosure) FROM operation_cooperations c JOIN operation_partners p ON p.id=c.partner_id WHERE c.active AND p.active AND (c.ends_at IS NULL OR c.ends_at>now()) AND ($1::uuid IS NULL OR cardinality(c.school_ids)=0 OR $1=ANY(c.school_ids)) ORDER BY c.id").bind(scope).fetch_all(&mut **tx).await?;
    Ok(
        json!({"id":"current","targets":targets,"categories":categories,"cooperations":cooperations}),
    )
}

pub(super) async fn manage_detail(
    context: CommandContext<'_, '_>,
    entity: String,
    id: Uuid,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    manage_auth(tx, actor, scope, &entity, "read").await?;
    get_manage(tx, scope, &entity, id).await
}

pub(super) async fn manage_list(
    context: CommandContext<'_, '_>,
    entity: String,
    query: CatalogQuery,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    manage_auth(tx, actor, scope, &entity, "read").await?;
    let name = table(&entity)?;
    let predicate = if entity == "home-shortcuts" {
        "school_id IS NOT DISTINCT FROM $1 AND kind='shortcut' AND deleted_at IS NULL"
    } else if entity == "operation-service-categories" {
        "school_id IS NOT DISTINCT FROM $1"
    } else {
        "$1::uuid IS NULL"
    };
    let rows: Vec<Uuid> = sqlx::query_scalar(&format!(
        "SELECT id FROM {name} WHERE {predicate} ORDER BY id"
    ))
    .bind(scope)
    .fetch_all(&mut **tx)
    .await?;
    let mut values = Vec::new();
    for id in rows {
        values.push(get_manage(tx, scope, &entity, id).await?);
    }
    let search = query.search.as_deref().unwrap_or_default().to_lowercase();
    values.retain(|value| value.to_string().to_lowercase().contains(&search));
    let (size, offset) = query.page().fetch_bounds()?;
    let items: Vec<_> = values
        .into_iter()
        .skip(offset as usize)
        .take(size as usize)
        .collect();
    Ok(json!({"id":"current","token":token(tx,scope).await?,"items":items}))
}

pub(super) async fn save(
    context: CommandContext<'_, '_>,
    entity: String,
    id: Option<Uuid>,
    input: Value,
) -> Result<Value> {
    let CommandContext {
        tx,
        actor,
        scope,
        repository,
    } = context;
    manage_auth(
        tx,
        actor,
        scope,
        &entity,
        if id.is_some() { "update" } else { "create" },
    )
    .await?;
    revision(tx, None, true).await?;
    if scope.is_some() {
        revision(tx, scope, true).await?;
    }
    let expected = input["revision"]
        .as_i64()
        .ok_or_else(|| Error::Invalid("版本无效".into()))?;
    if let Some(id) = id {
        if get_manage(tx, scope, &entity, id).await?["revision"] != expected {
            return Err(Error::Conflict);
        }
    } else {
        require(expected == 0, "新增不能指定旧版本")?;
    }
    let object = id.unwrap_or_else(Uuid::now_v7);
    match entity.as_str() {
        "home-shortcuts" => {
            let value: ShortcutInput = decode(&input)?;
            validate_shortcut(tx, actor, scope, &value).await?;
            write_shortcut(tx, scope, object, &value).await?;
            let snapshot = get_manage(tx, scope, &entity, object).await?;
            sqlx::query("INSERT INTO operation_resource_publications(id,resource_id,school_id,actor_id,snapshot) VALUES($1,$2,$3,$4,$5)").bind(Uuid::now_v7()).bind(object).bind(scope).bind(actor.id).bind(snapshot).execute(&mut **tx).await?;
        }
        "operation-service-targets" => {
            let config: TargetInput = decode(&input)?;
            validate_target(tx, &config, &repository.1).await?;
            sqlx::query("INSERT INTO operation_service_targets(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET revision=operation_service_targets.revision+1").bind(object).execute(&mut **tx).await?;
            sqlx::query("WITH withdrawn AS (UPDATE operation_target_versions SET state='withdrawn',revision=revision+1 WHERE target_id=$1 AND state IN ('approved','pending','draft') RETURNING id) INSERT INTO operation_target_reviews(id,version_id,actor_id,decision,reason) SELECT gen_random_uuid(),id,$2,'withdraw','目标配置修改，撤回旧版本' FROM withdrawn").bind(object).bind(actor.id).execute(&mut **tx).await?;
            sqlx::query("INSERT INTO operation_target_versions(id,target_id,config,state,creator_id,version_number,content_digest) SELECT $1,$2,$3,'draft',$4,coalesce(max(version_number),0)+1,$5 FROM operation_target_versions WHERE target_id=$2").bind(Uuid::now_v7()).bind(object).bind(&input).bind(actor.id).bind(crate::business::hash(&input.to_string())).execute(&mut **tx).await?;
        }
        "operation-service-categories" => {
            let value: CategoryInput = decode(&input)?;
            sqlx::query("INSERT INTO operation_service_categories(id,school_id,name,active,sort_order) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET name=$3,active=$4,sort_order=$5,revision=operation_service_categories.revision+1").bind(object).bind(scope).bind(value.name).bind(value.active).bind(value.sort_order).execute(&mut **tx).await?;
        }
        "operation-partners" => {
            let value: PartnerInput = decode(&input)?;
            if id.is_some() {
                withdraw_linked(tx, actor, "partner_id", object).await?;
            }
            sqlx::query("INSERT INTO operation_partners(id,name,contact,active) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET name=$2,contact=$3,active=$4,revision=operation_partners.revision+1").bind(object).bind(value.name).bind(value.contact).bind(value.active).execute(&mut **tx).await?;
        }
        "operation-cooperations" => {
            let value: CooperationInput = decode(&input)?;
            validate_schools(tx, &value.school_ids).await?;
            if id.is_some() {
                withdraw_linked(tx, actor, "cooperation_id", object).await?;
            }
            sqlx::query("SELECT id FROM operation_partners WHERE id=$1 AND active FOR SHARE")
                .bind(value.partner_id)
                .fetch_optional(&mut **tx)
                .await?
                .ok_or(Error::NotFound)?;
            sqlx::query("INSERT INTO operation_cooperations(id,partner_id,name,model,disclosure,channel_code,active,starts_at,ends_at,school_ids) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(id) DO UPDATE SET school_ids=$10,partner_id=$2,name=$3,model=$4,disclosure=$5,channel_code=$6,active=$7,starts_at=$8,ends_at=$9,revision=operation_cooperations.revision+1").bind(object).bind(value.partner_id).bind(value.name).bind(value.model).bind(value.disclosure).bind(value.channel_code).bind(value.active).bind(value.starts_at).bind(value.ends_at).bind(value.school_ids).execute(&mut **tx).await?;
        }
        "marketing-slots" => {
            let value: MarketingInput = decode(&input)?;
            sqlx::query("INSERT INTO marketing_slots(id,name,ad_unit_id,format,qualification,active,reward_scene) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET name=$2,ad_unit_id=$3,format=$4,qualification=$5,active=$6,reward_scene=$7,revision=marketing_slots.revision+1").bind(object).bind(value.name).bind(value.ad_unit_id).bind(value.format).bind(value.qualification).bind(value.active).bind(value.reward_scene).execute(&mut **tx).await?;
        }
        _ => return Err(Error::NotFound),
    }
    bump(tx, scope).await?;
    audit(
        tx,
        actor,
        scope,
        "operation.service.save",
        object,
        json!({"entity":entity}),
    )
    .await?;
    get_manage(tx, scope, &entity, object).await
}

pub(super) async fn delete(
    context: CommandContext<'_, '_>,
    entity: String,
    id: Uuid,
    expected: i64,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    require(
        matches!(
            entity.as_str(),
            "home-shortcuts" | "operation-service-categories"
        ),
        "此配置请通过停用或撤回处理",
    )?;
    manage_auth(tx, actor, scope, &entity, "delete").await?;
    revision(tx, None, true).await?;
    if scope.is_some() {
        revision(tx, scope, true).await?;
    }
    let current = get_manage(tx, scope, &entity, id).await?;
    if current["revision"] != expected {
        return Err(Error::Conflict);
    }
    if entity == "home-shortcuts" {
        // All service commands hold the global revision first. Lock affected school
        // revisions in a stable order before removing their inherited presentation.
        let schools: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT school_id FROM school_shortcut_overrides WHERE resource_id=$1 ORDER BY school_id")
            .bind(id).fetch_all(&mut **tx).await?;
        for school in &schools {
            revision(tx, Some(*school), true).await?;
        }
        sqlx::query("UPDATE operation_resources SET deleted_at=now(),active=false,category_id=NULL,revision=revision+1 WHERE id=$1").bind(id).execute(&mut **tx).await?;
        // The existing override DELETE trigger releases its live artwork references.
        // Immutable publication snapshots continue to retain their own references.
        sqlx::query("DELETE FROM school_shortcut_overrides WHERE resource_id=$1")
            .bind(id)
            .execute(&mut **tx)
            .await?;
        for school in schools {
            bump(tx, Some(school)).await?;
        }
    } else {
        let used: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM operation_resources WHERE category_id=$1 AND deleted_at IS NULL) OR EXISTS(SELECT 1 FROM school_shortcut_overrides o JOIN operation_resources r ON r.id=o.resource_id WHERE o.presentation->>'category_id'=$1::text AND r.deleted_at IS NULL)").bind(id).fetch_one(&mut **tx).await?;
        require(!used, "分类仍被入口引用，请先移除引用或停用分类")?;
        // Upgraded databases may still contain category links on old tombstones.
        sqlx::query("UPDATE operation_resources SET category_id=NULL,revision=revision+1 WHERE category_id=$1 AND deleted_at IS NOT NULL")
            .bind(id).execute(&mut **tx).await?;
        sqlx::query("DELETE FROM operation_service_categories WHERE id=$1")
            .bind(id)
            .execute(&mut **tx)
            .await?;
    }
    bump(tx, scope).await?;
    audit(
        tx,
        actor,
        scope,
        "operation.service.delete",
        id,
        json!({"entity":entity}),
    )
    .await?;
    Ok(Value::Null)
}
