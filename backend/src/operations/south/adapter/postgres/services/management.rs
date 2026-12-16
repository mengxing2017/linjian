use super::*;

pub(super) async fn post_options(
    context: CommandContext<'_, '_>,
    search: String,
    selected: Option<Uuid>,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    manage_auth(tx, actor, Some(scope), false).await?;
    let rows: Vec<(Uuid, String, String, bool)> = sqlx::query_as(
        "SELECT p.id,p.title,p.content,EXISTS(SELECT 1 FROM post_images i WHERE i.school_id=p.school_id AND i.post_id=p.id)
         FROM posts p WHERE p.school_id=$1 AND linjian_post_public(p)
         AND (p.id=$3 OR $2='' OR strpos(lower(p.title),lower($2))>0 OR strpos(lower(p.content),lower($2))>0)
         ORDER BY (p.id IS NOT DISTINCT FROM $3) DESC,p.display_published_at DESC NULLS LAST,p.id LIMIT 30",
    )
        .bind(scope).bind(search.trim()).bind(selected).fetch_all(&mut **tx).await?;
    let items: Vec<_> = rows
        .into_iter()
        .map(|(id, title, content, has_images)| {
            let display_label =
                crate::community::domain::post_text::display_label(&title, &content, has_images);
            json!({"id":id,"title":title,"display_label":display_label})
        })
        .collect();
    Ok(json!({"id":"current","items":items}))
}

pub(super) async fn get_manage(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
    entity: &str,
    id: Uuid,
) -> Result<Value> {
    let name = table(entity)?;
    let predicate = if entity == "home-shortcuts" {
        " AND school_id IS NOT DISTINCT FROM $2 AND kind='shortcut' AND deleted_at IS NULL"
    } else {
        " AND $2::uuid IS NULL"
    };
    let projection = if entity == "home-shortcuts" {
        "to_jsonb(t) || CASE WHEN t.action->>'kind'='external' THEN jsonb_build_object('action',jsonb_build_object('kind','external','config',v.config)) ELSE '{}'::jsonb END"
    } else {
        "to_jsonb(t)"
    };
    let join = if entity == "home-shortcuts" {
        " LEFT JOIN operation_entry_versions v ON v.entry_id=t.id AND v.id=t.target_version_id"
    } else {
        ""
    };
    let predicate = predicate
        .replace("school_id", "t.school_id")
        .replace("kind", "t.kind")
        .replace("deleted_at", "t.deleted_at");
    let mut record: Value = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT {projection} FROM {name} t{join} WHERE t.id=$1{predicate}"
    )))
    .bind(id)
    .bind(scope)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(Error::NotFound)?;
    if record["action"]["kind"] == "external" {
        let action = &record["action"]["config"]["action"];
        let link = (action["kind"] == "mini_program")
            .then(|| action["short_link"].as_str())
            .flatten()
            .unwrap_or_default();
        record["action"]["config"] = json!({"action":{"kind":"mini_program","short_link":link}});
    }
    if entity == "home-shortcuts"
        && let Some(image) = record["image_ref"].as_object_mut()
    {
        let tone = image.remove("tone");
        record["icon_tone"] = tone.unwrap_or(Value::Null);
    }
    Ok(record)
}

pub(super) async fn manage_detail(
    context: CommandContext<'_, '_>,
    entity: String,
    id: Uuid,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    manage_auth(tx, actor, scope, false).await?;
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
    manage_auth(tx, actor, scope, false).await?;
    let name = table(&entity)?;
    let predicate = if entity == "home-shortcuts" {
        "school_id IS NOT DISTINCT FROM $1 AND kind='shortcut' AND deleted_at IS NULL"
    } else {
        "$1::uuid IS NULL"
    };
    let rows: Vec<Uuid> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "SELECT id FROM {name} WHERE {predicate} ORDER BY id"
    )))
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
        tx, actor, scope, ..
    } = context;
    manage_auth(tx, actor, scope, true).await?;
    revision(tx, None, true).await?;
    if scope.is_some() {
        revision(tx, scope, true).await?;
    }
    let expected = input["revision"]
        .as_i64()
        .ok_or_else(|| Error::Invalid("版本无效".into()))?;
    let current = if let Some(id) = id {
        let current = get_manage(tx, scope, &entity, id).await?;
        if current["revision"] != expected {
            return Err(Error::Conflict);
        }
        current
    } else {
        require(expected == 0, "新增不能指定旧版本")?;
        Value::Null
    };
    let object = id.unwrap_or_else(Uuid::now_v7);
    match entity.as_str() {
        "home-shortcuts" => {
            let mut value: ShortcutInput = decode(&input)?;
            let current_tag =
                serde_json::from_value::<Option<Uuid>>(current["category_tag_id"].clone())
                    .map_err(|error| Error::Invalid(error.to_string()))?;
            if input.get("category_tag_id").is_none() {
                value.category_tag_id = current_tag;
            }
            if value.icon_tone.is_none() {
                value.icon_tone = serde_json::from_value(current["icon_tone"].clone())
                    .map_err(|error| Error::Invalid(error.to_string()))?;
            }
            if let Some(tag) = value
                .category_tag_id
                .filter(|tag| Some(*tag) != current_tag)
            {
                let available: bool = sqlx::query_scalar(
                    "SELECT EXISTS(SELECT 1 FROM operation_service_tags WHERE id=$1 AND NOT archived)",
                ).bind(tag).fetch_one(&mut **tx).await?;
                require(available, "分类标签不可用")?;
            }
            value.title = value.title.trim().to_owned();
            value.subtitle.clear();
            value.badge.clear();
            value.sort_order = current["sort_order"].as_i64().unwrap_or_default() as i32;
            value.starts_at = serde_json::from_value(current["starts_at"].clone())
                .map_err(|error| Error::Invalid(error.to_string()))?;
            value.ends_at = serde_json::from_value(current["ends_at"].clone())
                .map_err(|error| Error::Invalid(error.to_string()))?;
            if id.is_none() {
                value.active = false;
                value.featured = false;
            }
            validate_shortcut(tx, scope, &value.action).await?;
            write_shortcut(tx, actor, scope, object, &value).await?;
            publish_snapshot(tx, actor, scope, object).await?;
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

async fn publish_snapshot(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    id: Uuid,
) -> Result<()> {
    sqlx::query("INSERT INTO operation_resource_publications(id,resource_id,school_id,actor_id,snapshot) SELECT $1,r.id,$2,$3,to_jsonb(r)-'note' FROM operation_resources r WHERE r.id=$4")
        .bind(Uuid::now_v7()).bind(scope).bind(actor.id).bind(id).execute(&mut **tx).await?;
    Ok(())
}

pub(super) async fn set_status(
    context: CommandContext<'_, '_>,
    id: Uuid,
    input: ShortcutStatusInput,
) -> Result<Value> {
    let CommandContext { tx, actor, scope } = context;
    manage_auth(tx, actor, scope, true).await?;
    revision(tx, None, true).await?;
    if scope.is_some() {
        revision(tx, scope, true).await?;
    }
    let current = get_manage(tx, scope, "home-shortcuts", id).await?;
    if current["revision"] != input.revision {
        return Err(Error::Conflict);
    }
    if input.active {
        let action = if current["action"]["kind"] == "external" {
            let config: Value = sqlx::query_scalar("SELECT v.config FROM operation_entry_versions v JOIN operation_resources r ON r.target_version_id=v.id AND v.entry_id=r.id WHERE r.id=$1 AND v.state='ready' FOR SHARE OF v")
                .bind(id).fetch_optional(&mut **tx).await?
                .ok_or_else(|| Error::Invalid("第三方小程序目标不可用".into()))?;
            ShortcutAction::External {
                config: Box::new(decode(&config)?),
            }
        } else {
            decode(&current["action"])?
        };
        validate_shortcut(tx, scope, &action).await?;
    }
    sqlx::query("UPDATE operation_resources SET active=$2,revision=revision+1 WHERE id=$1")
        .bind(id)
        .bind(input.active)
        .execute(&mut **tx)
        .await?;
    publish_snapshot(tx, actor, scope, id).await?;
    bump(tx, scope).await?;
    audit(
        tx,
        actor,
        scope,
        "operation.shortcut.status",
        id,
        json!({"active":input.active,"revision":input.revision+1}),
    )
    .await?;
    get_manage(tx, scope, "home-shortcuts", id).await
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
    manage_auth(tx, actor, scope, true).await?;
    revision(tx, None, true).await?;
    if scope.is_some() {
        revision(tx, scope, true).await?;
    }
    let current = get_manage(tx, scope, &entity, id).await?;
    if current["revision"] != expected {
        return Err(Error::Conflict);
    }
    sqlx::query("UPDATE operation_resources SET deleted_at=now(),active=false,revision=revision+1 WHERE id=$1")
        .bind(id).execute(&mut **tx).await?;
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
