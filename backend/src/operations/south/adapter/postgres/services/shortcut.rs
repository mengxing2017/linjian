use super::*;

pub(super) fn shortcut_input(mut row: Value) -> Result<ShortcutInput> {
    let fields = [
        "revision",
        "title",
        "subtitle",
        "badge",
        "image_ref",
        "note",
        "action",
        "active",
        "featured",
        "sort_order",
        "starts_at",
        "ends_at",
    ];
    row.as_object_mut()
        .ok_or(Error::Unavailable)?
        .retain(|key, _| fields.contains(&key.as_str()));
    decode(&row)
}

pub(super) async fn validate_shortcut(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    input: &ShortcutInput,
) -> Result<()> {
    let ImageRef::Asset { id } = input.image_ref;
    check_image(tx, scope, id).await?;
    if !actor.platform_admin && scope.is_some() {
        let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets WHERE id=$1 AND artwork_permission LIKE 'operation.shortcut.%')").bind(id).fetch_one(&mut **tx).await?;
        if !valid {
            return Err(Error::Forbidden);
        }
    }
    match &input.action {
        ShortcutAction::InternalPage { page, object_id } => {
            check_action(
                tx,
                scope,
                &ResourceAction::InternalPage {
                    page: page.clone(),
                    object_id: *object_id,
                },
            )
            .await?
        }
        ShortcutAction::External { .. } => {
            actor.platform()?;
            require(scope.is_none(), "本校入口不能配置外部动作")?;
        }
        ShortcutAction::None => {}
    }
    Ok(())
}

pub(super) async fn write_shortcut(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    object: Uuid,
    value: &ShortcutInput,
    files: &crate::media::south::adapter::filesystem::Files,
) -> Result<()> {
    let external = match &value.action {
        ShortcutAction::External { config } => {
            validate_target(tx, config, files).await?;
            Some(json!(config))
        }
        _ => None,
    };
    let current: Option<(Uuid, Value)> = sqlx::query_as("SELECT v.id,v.config FROM operation_resources r JOIN operation_entry_versions v ON v.id=r.target_version_id AND v.entry_id=r.id WHERE r.id=$1")
        .bind(object).fetch_optional(&mut **tx).await?;
    let unchanged = external
        .as_ref()
        .zip(current.as_ref())
        .is_some_and(|(config, (_, previous))| config == previous);
    if current.is_some() && !unchanged {
        withdraw_versions(tx, actor, object).await?;
    }
    let action = if external.is_some() {
        json!({"kind":"external"})
    } else {
        json!(value.action)
    };
    let previous = if unchanged {
        current.map(|(id, _)| id)
    } else {
        None
    };
    sqlx::query("INSERT INTO operation_resources(id,school_id,kind,title,subtitle,badge,image_ref,note,action,target_version_id,active,featured,sort_order,starts_at,ends_at) VALUES($1,$2,'shortcut',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(id) DO UPDATE SET title=$3,subtitle=$4,badge=$5,image_ref=$6,note=$7,action=$8,target_version_id=$9,active=$10,featured=$11,sort_order=$12,starts_at=$13,ends_at=$14,revision=operation_resources.revision+1")
        .bind(object).bind(scope).bind(&value.title).bind(&value.subtitle).bind(&value.badge).bind(json!(value.image_ref)).bind(&value.note).bind(action).bind(previous).bind(value.active).bind(value.featured).bind(value.sort_order).bind(value.starts_at).bind(value.ends_at).execute(&mut **tx).await?;
    if let Some(config) = external.filter(|_| !unchanged) {
        let version = Uuid::now_v7();
        sqlx::query("INSERT INTO operation_entry_versions(id,entry_id,config,state,creator_id,version_number,content_digest) SELECT $1,$2,$3,'draft',$4,coalesce(max(version_number),0)+1,$5 FROM operation_entry_versions WHERE entry_id=$2")
            .bind(version).bind(object).bind(&config).bind(actor.id).bind(crate::business::hash(&config.to_string())).execute(&mut **tx).await?;
        sqlx::query("UPDATE operation_resources SET target_version_id=$2 WHERE id=$1")
            .bind(object)
            .bind(version)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}

pub(super) async fn draft_preview(
    context: CommandContext<'_, '_>,
    input: DraftPreviewInput,
) -> Result<Value> {
    let CommandContext {
        tx,
        actor,
        scope,
        repository,
    } = context;
    let school = school(scope)?;
    auth(tx, actor, Some(school), "operation.shortcut.preview").await?;
    let source = if input.platform_default {
        actor.platform()?;
        None
    } else {
        Some(school)
    };
    manage_auth(
        tx,
        actor,
        source,
        "home-shortcuts",
        if input.resource_id.is_some() {
            "update"
        } else {
            "create"
        },
    )
    .await?;
    revision(tx, None, true).await?;
    revision(tx, Some(school), true).await?;
    if token(tx, Some(school)).await? != input.token {
        return Err(Error::Conflict);
    }
    if let Some(id) = input.resource_id {
        if get_manage(tx, source, "home-shortcuts", id).await?["revision"] != input.draft.revision {
            return Err(Error::Conflict);
        }
    } else {
        require(input.draft.revision == 0, "新增不能指定旧版本")?;
    }
    validate_shortcut(tx, actor, source, &input.draft).await?;
    let id = input.resource_id.unwrap_or_else(Uuid::now_v7);
    sqlx::query("SAVEPOINT operation_preview")
        .execute(&mut **tx)
        .await?;
    write_shortcut(tx, actor, source, id, &input.draft, &repository.1).await?;
    let rows = select(tx, school, input.at, true).await?;
    sqlx::query("ROLLBACK TO SAVEPOINT operation_preview")
        .execute(&mut **tx)
        .await?;
    sqlx::query("RELEASE SAVEPOINT operation_preview")
        .execute(&mut **tx)
        .await?;
    Ok(
        json!({"id":"current","server_time":Utc::now(),"token":input.token,"items":rows,"featured":[],"has_more":false,"preview":true}),
    )
}

pub(super) async fn overlay(
    context: CommandContext<'_, '_>,
    id: Uuid,
    input: OverrideInput,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth(tx, actor, Some(scope), "operation.shortcut.update").await?;
    revision(tx, None, true).await?;
    revision(tx, Some(scope), true).await?;
    if token(tx, Some(scope)).await? != input.token {
        return Err(Error::Conflict);
    }
    sqlx::query("SELECT id FROM operation_resources WHERE id=$1 AND kind='shortcut' AND school_id IS NULL AND deleted_at IS NULL FOR SHARE").bind(id).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    if input.presentation.active == Some(true) {
        let value = shortcut_input(get_manage(tx, None, "home-shortcuts", id).await?)?;
        require(value.active, "平台停用的入口不能由学校重新启用")?;
        validate_shortcut(tx, actor, None, &value).await?;
    }
    if let Some(ImageRef::Asset { id: asset }) = &input.presentation.image_ref {
        check_image(tx, Some(scope), *asset).await?;
        if !actor.platform_admin {
            let valid:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets WHERE id=$1 AND artwork_permission LIKE 'operation.shortcut.%')").bind(asset).fetch_one(&mut **tx).await?;
            if !valid {
                return Err(Error::Forbidden);
            }
        }
    }
    let current: Option<i64> = sqlx::query_scalar(
        "SELECT revision FROM school_shortcut_overrides WHERE school_id=$1 AND resource_id=$2",
    )
    .bind(scope)
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    if current.unwrap_or(0) != input.revision {
        return Err(Error::Conflict);
    }
    sqlx::query("INSERT INTO school_shortcut_overrides(id,school_id,resource_id,presentation) VALUES($1,$2,$3,$4) ON CONFLICT(school_id,resource_id) DO UPDATE SET presentation=$4,revision=school_shortcut_overrides.revision+1").bind(Uuid::now_v7()).bind(scope).bind(id).bind(json!(input.presentation)).execute(&mut **tx).await?;
    bump(tx, Some(scope)).await?;
    audit(
        tx,
        actor,
        Some(scope),
        "operation.override.save",
        id,
        json!({"revision":input.revision+1}),
    )
    .await?;
    Ok(json!({"id":id,"token":token(tx,Some(scope)).await?}))
}

pub(super) async fn reset(
    context: CommandContext<'_, '_>,
    id: Uuid,
    expected: i64,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth(tx, actor, Some(scope), "operation.shortcut.update").await?;
    revision(tx, None, true).await?;
    revision(tx, Some(scope), true).await?;
    let affected=sqlx::query("DELETE FROM school_shortcut_overrides WHERE school_id=$1 AND resource_id=$2 AND revision=$3").bind(scope).bind(id).bind(expected).execute(&mut **tx).await?.rows_affected();
    if affected != 1 {
        return Err(Error::Conflict);
    }
    bump(tx, Some(scope)).await?;
    audit(
        tx,
        actor,
        Some(scope),
        "operation.override.reset",
        id,
        json!({}),
    )
    .await?;
    Ok(json!({"id":id,"token":token(tx,Some(scope)).await?}))
}

pub(super) async fn batch(
    context: CommandContext<'_, '_>,
    reorder: bool,
    input: BatchInput,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth(tx, actor, Some(scope), "operation.shortcut.update").await?;
    revision(tx, None, true).await?;
    revision(tx, Some(scope), true).await?;
    if token(tx, Some(scope)).await? != input.token {
        return Err(Error::Conflict);
    }
    let rows = select(tx, scope, Utc::now(), true).await?;
    if reorder {
        require(
            rows.len() == input.items.len()
                && rows.iter().all(|row| {
                    input
                        .items
                        .iter()
                        .any(|item| row["id"] == item.id.to_string())
                }),
            "排序必须提交完整集合",
        )?;
    }
    for (position, item) in input.items.iter().enumerate() {
        let row = rows
            .iter()
            .find(|row| row["id"] == item.id.to_string())
            .ok_or(Error::NotFound)?;
        let local = !row["school_id"].is_null();
        if row[if local {
            "revision"
        } else {
            "override_revision"
        }] != item.revision
        {
            return Err(Error::Conflict);
        }
        let mut patch = json!({});
        if reorder {
            patch["sort_order"] = json!(input.items.len() - position);
        } else {
            let active = item
                .active
                .ok_or_else(|| Error::Invalid("缺少启停状态".into()))?;
            if active {
                let source = if local { Some(scope) } else { None };
                let value =
                    shortcut_input(get_manage(tx, source, "home-shortcuts", item.id).await?)?;
                require(local || value.active, "平台停用的入口不能由学校重新启用")?;
                require(
                    value.ends_at.is_none_or(|end| end > Utc::now()),
                    "入口已结束展示",
                )?;
                validate_shortcut(tx, actor, source, &value).await?;
            }
            patch["active"] = json!(active);
        }
        if local {
            sqlx::query("UPDATE operation_resources SET sort_order=coalesce(($2::jsonb->>'sort_order')::integer,sort_order),active=coalesce(($2::jsonb->>'active')::boolean,active),revision=revision+1 WHERE id=$1").bind(item.id).bind(patch).execute(&mut **tx).await?;
        } else {
            sqlx::query("INSERT INTO school_shortcut_overrides(id,school_id,resource_id,presentation) VALUES($1,$2,$3,$4) ON CONFLICT(school_id,resource_id) DO UPDATE SET presentation=school_shortcut_overrides.presentation||$4,revision=school_shortcut_overrides.revision+1").bind(Uuid::now_v7()).bind(scope).bind(item.id).bind(patch).execute(&mut **tx).await?;
        }
    }
    bump(tx, Some(scope)).await?;
    audit(
        tx,
        actor,
        Some(scope),
        "operation.shortcut.batch",
        scope,
        json!({"reorder":reorder,"count":input.items.len()}),
    )
    .await?;
    Ok(json!({"id":"current","token":token(tx,Some(scope)).await?}))
}
