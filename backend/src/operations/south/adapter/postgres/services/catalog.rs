use super::*;

pub(super) async fn select(
    tx: &mut Transaction<'_, Postgres>,
    scope: Uuid,
    at: DateTime<Utc>,
    preview: bool,
) -> Result<Vec<Value>> {
    let rows: Vec<Value> = sqlx::query_scalar("SELECT to_jsonb(r)||jsonb_build_object('override',coalesce(o.presentation,'{}'::jsonb),'override_revision',coalesce(o.revision,0),'version_state',v.state,'target_config',v.config) FROM operation_resources r LEFT JOIN school_shortcut_overrides o ON o.resource_id=r.id AND o.school_id=$1 LEFT JOIN operation_entry_versions v ON v.id=r.target_version_id AND v.entry_id=r.id WHERE r.kind='shortcut' AND r.deleted_at IS NULL AND (r.school_id IS NULL OR r.school_id=$1)").bind(scope).fetch_all(&mut **tx).await?;
    let mut result = Vec::new();
    for mut row in rows {
        let source_active = row["active"] == true;
        let overlay: Presentation = decode(&row["override"])?;
        let inherited_icon = row["image_ref"].clone();
        for (key, value) in [
            ("title", overlay.title.map(Value::String)),
            ("subtitle", overlay.subtitle.map(Value::String)),
            ("badge", overlay.badge.map(Value::String)),
            ("image_ref", overlay.image_ref.map(|value| json!(value))),
            ("active", overlay.active.map(Value::Bool)),
            ("featured", overlay.featured.map(Value::Bool)),
            ("sort_order", overlay.sort_order.map(|value| json!(value))),
        ] {
            if let Some(value) = value {
                row[key] = value;
            }
        }
        let mut reason = None;
        if row["active"] != true {
            reason = Some("入口已停用");
        }
        if row["school_id"].is_null() && !source_active {
            reason = Some("平台入口已停用");
        }
        for (key, start) in [("starts_at", true), ("ends_at", false)] {
            if let Some(value) = row[key]
                .as_str()
                .and_then(|value| value.parse::<DateTime<Utc>>().ok())
                && ((start && at < value) || (!start && at >= value))
            {
                reason = Some("入口不在展示期限");
            }
        }
        let mut destination = Value::Null;
        let mut disclosure = Value::Null;
        let mut promoted = false;
        if row["action"]["kind"] == "external" {
            if row["version_state"] != "approved" {
                reason = Some("外部动作未批准或已撤回");
            }
            if let Ok(config) = decode::<TargetInput>(&row["target_config"]) {
                if config
                    .school_ids
                    .as_ref()
                    .is_some_and(|ids| !ids.contains(&scope))
                {
                    reason = Some("入口不适用于当前学校");
                }
                disclosure = json!({"provider":config.provider,"purpose":config.purpose,"disclosure":config.disclosure,"contact":config.contact,"complaint":config.complaint});
                promoted = config.promoted;
                let mut action = json!(config.action);
                let key = action["kind"]
                    .as_str()
                    .ok_or(Error::Unavailable)?
                    .to_owned();
                let version = row["target_version_id"]
                    .as_str()
                    .ok_or(Error::Unavailable)?;
                let entry = row["id"].as_str().ok_or(Error::Unavailable)?;
                let label = match config.action {
                    ChannelAction::QrCode { asset_id } => {
                        action = json!({"kind":"qr_code","image_url":format!("/api/v1/schools/{scope}/operation-services/{entry}/media/{asset_id}?channel={key}&version={version}")});
                        "查看服务二维码"
                    }
                    ChannelAction::CopyLink { .. } => "复制服务链接",
                    _ => "打开服务",
                };
                row["action"] = json!({"kind":"external","version_id":version,"channel":key});
                destination = json!({"key":key,"label":label,"action":action});
            } else {
                reason = Some("外部动作不可用");
            }
        } else if row["action"]["kind"] == "internal_page" && row["action"]["page"] == "post" {
            let post_id = row["action"]["object_id"]
                .as_str()
                .and_then(|value| value.parse::<Uuid>().ok());
            let visible: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts WHERE id=$1 AND school_id=$2 AND linjian_post_public(posts))").bind(post_id).bind(scope).fetch_one(&mut **tx).await?;
            if !visible {
                reason = Some("帖子不可见");
            }
        }
        let image: Uuid = row["image_ref"]["id"]
            .as_str()
            .and_then(|value| value.parse().ok())
            .ok_or(Error::Unavailable)?;
        let image_scope = if row["image_ref"] != inherited_icon {
            Some(scope)
        } else {
            row["school_id"]
                .as_str()
                .and_then(|value| value.parse::<Uuid>().ok())
        };
        let valid: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM operational_media WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2)").bind(image).bind(image_scope).fetch_one(&mut **tx).await?;
        if !valid {
            reason = Some("素材不可用");
        }
        if reason.is_some() && !preview {
            continue;
        }
        let mut value = json!({"id":row["id"],"school_id":row["school_id"],"title":row["title"],"subtitle":row["subtitle"],"badge":if promoted { json!("合作推广") } else { row["badge"].clone() },"image_url":format!("/api/v1/schools/{scope}/operation-services/{}/media/{image}",row["id"].as_str().unwrap_or("")),"featured":row["featured"],"sort_order":row["sort_order"],"starts_at":row["starts_at"],"ends_at":row["ends_at"],"action":row["action"],"destination":destination,"disclosure":disclosure,"promoted":promoted,"revision":row["revision"],"override_revision":row["override_revision"]});
        if preview {
            value["destination"] = Value::Null;
            value["hidden_reason"] = json!(reason);
        }
        result.push(value);
    }
    result.sort_by(|left, right| {
        right["sort_order"]
            .as_i64()
            .cmp(&left["sort_order"].as_i64())
            .then_with(|| {
                left["school_id"]
                    .is_null()
                    .cmp(&right["school_id"].is_null())
            })
            .then_with(|| left["id"].as_str().cmp(&right["id"].as_str()))
    });
    Ok(result)
}

pub(super) async fn selected(
    tx: &mut Transaction<'_, Postgres>,
    scope: Uuid,
    id: Uuid,
) -> Result<Value> {
    select(tx, scope, Utc::now(), false)
        .await?
        .into_iter()
        .find(|value| value["id"] == id.to_string())
        .ok_or(Error::NotFound)
}

fn summary(mut entry: Value) -> Value {
    entry["destination"] = Value::Null;
    entry["disclosure"] = Value::Null;
    entry
}

pub(crate) async fn home_catalog(tx: &mut Transaction<'_, Postgres>, scope: Uuid) -> Result<Value> {
    let shortcuts: Vec<Value> = select(tx, scope, Utc::now(), false)
        .await?
        .into_iter()
        .filter(|value| value["featured"] == true)
        .take(8)
        .map(summary)
        .collect();
    Ok(json!({"shortcuts":shortcuts,"token":token(tx,Some(scope)).await?}))
}

pub(super) async fn catalog(
    context: CommandContext<'_, '_>,
    query: CatalogQuery,
    preview_command: bool,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let preview = preview_command;
    let scope = school(scope)?;
    auth_read(
        tx,
        actor,
        Some(scope),
        if preview {
            "operation.shortcut.preview"
        } else {
            "member"
        },
    )
    .await?;
    let at = if preview { query.at } else { None }.unwrap_or_else(Utc::now);
    let rows = select(tx, scope, at, preview).await?;
    let search = query.search.as_deref().unwrap_or("").to_lowercase();
    let all: Vec<_> = rows
        .into_iter()
        .filter(|value| {
            value["title"]
                .as_str()
                .unwrap_or("")
                .to_lowercase()
                .contains(&search)
                || value["subtitle"]
                    .as_str()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&search)
        })
        .map(summary)
        .collect();
    let featured: Vec<_> = all
        .iter()
        .filter(|value| value["featured"] == true)
        .take(8)
        .cloned()
        .collect();
    let (size, offset) = query.page().bounds()?;
    let more = all.len() > ((offset + size) as usize);
    let items: Vec<_> = all
        .into_iter()
        .skip(offset as usize)
        .take(size as usize)
        .collect();
    Ok(
        json!({"id":"current","server_time":Utc::now(),"token":token(tx,Some(scope)).await?,"featured":featured,"items":items,"has_more":more,"preview":preview}),
    )
}

pub(super) async fn detail(context: CommandContext<'_, '_>, id: Uuid) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth_read(tx, actor, Some(scope), "member").await?;
    let mut result = selected(tx, scope, id).await?;
    result["server_time"] = json!(Utc::now());
    Ok(result)
}

pub(super) async fn resolve(
    context: CommandContext<'_, '_>,
    id: Uuid,
    version: Option<Uuid>,
    channel: Option<String>,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth_read(tx, actor, Some(scope), "member").await?;
    let mut result = selected(tx, scope, id).await?;
    if result["action"]["kind"] == "external" || version.is_some() {
        require(
            version.is_some_and(|version| result["action"]["version_id"] == version.to_string()),
            "入口版本已变化，请刷新",
        )?;
    }
    if let Some(channel) = channel {
        require(result["destination"]["key"] == channel, "外部动作已不可用")?;
    }
    result["server_time"] = json!(Utc::now());
    Ok(result)
}

pub(super) async fn media(
    context: CommandContext<'_, '_>,
    id: Uuid,
    expected_asset: Uuid,
    expected_version: Option<Uuid>,
    channel: Option<String>,
) -> Result<Uuid> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth_read(tx, actor, Some(scope), "member").await?;
    selected(tx, scope, id).await?;
    let asset = if let Some(channel) = channel {
        let version: Uuid =
            sqlx::query_scalar("SELECT target_version_id FROM operation_resources WHERE id=$1")
                .bind(id)
                .fetch_one(&mut **tx)
                .await?;
        require(expected_version == Some(version), "二维码目标版本已变化")?;
        let config = channel_config(tx, version, false).await?;
        match config.action {
            ChannelAction::QrCode { asset_id } if channel == "qr_code" => asset_id,
            _ => return Err(Error::NotFound),
        }
    } else {
        let reference:Value=sqlx::query_scalar("SELECT coalesce(o.presentation->'image_ref',r.image_ref) FROM operation_resources r LEFT JOIN school_shortcut_overrides o ON o.resource_id=r.id AND o.school_id=$2 WHERE r.id=$1").bind(id).bind(scope).fetch_one(&mut **tx).await?;
        crate::business::uuid(&reference, "id")?
    };
    require(asset == expected_asset, "服务素材已变化")?;
    Ok(asset)
}
