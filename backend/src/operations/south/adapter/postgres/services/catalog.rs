use super::*;

pub(super) async fn select(
    tx: &mut Transaction<'_, Postgres>,
    scope: Uuid,
    at: DateTime<Utc>,
    preview: bool,
) -> Result<Vec<Value>> {
    let rows: Vec<Value> = sqlx::query_scalar("SELECT to_jsonb(r)||jsonb_build_object('override',coalesce(o.presentation,'{}'::jsonb),'override_revision',coalesce(o.revision,0),'category_name',c.name,'category_active',coalesce(c.active,true),'version_state',v.state,'target_config',v.config,'cooperation',CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('name',p.name,'model',p.model,'disclosure',p.disclosure,'active',p.active AND partner.active,'starts_at',p.starts_at,'ends_at',p.ends_at,'school_ids',p.school_ids) END) FROM operation_resources r LEFT JOIN school_shortcut_overrides o ON o.resource_id=r.id AND o.school_id=$1 LEFT JOIN operation_service_categories c ON c.id=r.category_id LEFT JOIN operation_target_versions v ON v.id=r.target_version_id LEFT JOIN operation_cooperations p ON p.id=r.cooperation_id LEFT JOIN operation_partners partner ON partner.id=p.partner_id WHERE r.kind='shortcut' AND r.deleted_at IS NULL AND (r.school_id IS NULL OR r.school_id=$1)").bind(scope).fetch_all(&mut **tx).await?;
    let mut result = Vec::new();
    for mut row in rows {
        let source_active = row["active"] == true;
        let overlay: Presentation = decode(&row["override"])?;
        let inherited_icon = row["image_ref"].clone();
        for (key, value) in [
            ("category_id", overlay.category_id.map(|value| json!(value))),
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
        if overlay.category_id.is_some() {
            let category: Option<Uuid> = serde_json::from_value(row["category_id"].clone())
                .map_err(|_| Error::Unavailable)?;
            let info:Option<(String,bool)>=sqlx::query_as("SELECT name,active FROM operation_service_categories WHERE id=$1 AND (school_id IS NULL OR school_id=$2)").bind(category).bind(scope).fetch_optional(&mut **tx).await?;
            row["category_name"] = json!(info.as_ref().map(|value| &value.0));
            row["category_active"] = json!(category.is_none() || info.is_some_and(|value| value.1));
        }
        let mut reason = None;
        if row["active"] != true {
            reason = Some("入口已停用");
        }
        if row["school_id"].is_null() && !source_active {
            reason = Some("平台入口已停用");
        }
        if row["category_active"] != true {
            reason = Some("分类已停用");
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
        if row["cooperation"].is_object() {
            if row["cooperation"]["school_ids"]
                .as_array()
                .is_some_and(|items| !items.is_empty() && !items.contains(&json!(scope)))
            {
                reason = Some("合作不适用于当前学校");
            }
            if row["cooperation"]["active"] != true {
                reason = Some("合作已暂停");
            }
            for (key, start) in [("starts_at", true), ("ends_at", false)] {
                if let Some(value) = row["cooperation"][key]
                    .as_str()
                    .and_then(|value| value.parse::<DateTime<Utc>>().ok())
                    && ((start && at < value) || (!start && at >= value))
                {
                    reason = Some("合作不在有效期限");
                }
            }
        }
        let mut channels = Vec::new();
        let mut disclosure = Value::Null;
        if row["action"]["kind"] == "target_channel" {
            if row["version_state"] != "approved" {
                reason = Some("服务目标未批准或已撤回");
            }
            if let Ok(config) = decode::<TargetInput>(&row["target_config"]) {
                if !config.school_ids.is_empty() && !config.school_ids.contains(&scope) {
                    reason = Some("目标不适用于当前学校");
                }
                if config.cooperation_id
                    != serde_json::from_value::<Option<Uuid>>(row["cooperation_id"].clone())
                        .map_err(|_| Error::Unavailable)?
                {
                    reason = Some("合作与目标版本不一致");
                }
                disclosure = json!({"provider":config.provider,"purpose":config.purpose,"disclosure":config.disclosure,"partner_id":config.partner_id,"contact":config.contact,"complaint":config.complaint});
                for mut channel in config.channels {
                    if let ChannelAction::QrCode { asset_id } = channel.action {
                        let key = channel.key.clone();
                        channels.push(json!({"key":key,"label":channel.label,"action":{"kind":"qr_code","image_url":format!("/api/v1/schools/{scope}/operation-services/{}/media/{asset_id}?channel={key}&version={}",row["id"].as_str().unwrap_or(""),row["action"]["version_id"].as_str().unwrap_or(""))}}));
                    } else {
                        if let Some(code) = sqlx_channel_code(tx, &row).await? {
                            match &mut channel.action {
                                ChannelAction::MiniProgram { path, .. } => {
                                    let separator = if path.contains('?') { "&" } else { "?" };
                                    *path = format!(
                                        "{path}{separator}linjian_channel={code}&linjian_school={scope}"
                                    );
                                }
                                ChannelAction::WebView { url }
                                | ChannelAction::CopyLink { url } => {
                                    let mut parsed =
                                        url::Url::parse(url).map_err(|_| Error::Unavailable)?;
                                    parsed
                                        .query_pairs_mut()
                                        .append_pair("linjian_channel", &code)
                                        .append_pair("linjian_school", &scope.to_string());
                                    *url = parsed.into();
                                }
                                _ => {}
                            }
                        }
                        channels.push(json!(channel));
                    }
                }
                if !channels
                    .iter()
                    .any(|item| item["key"] == row["action"]["channel"])
                {
                    reason = Some("目标渠道不可用");
                }
            } else {
                reason = Some("目标配置不可用");
            }
        } else if row["action"]["kind"] == "internal_page" && row["action"]["page"] == "post" {
            let post_id = row["action"]["object_id"]
                .as_str()
                .and_then(|value| value.parse::<Uuid>().ok());
            let visible: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts WHERE id=$1 AND school_id=$2 AND visibility='visible' AND audit_status='approved')").bind(post_id).bind(scope).fetch_one(&mut **tx).await?;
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
        if matches!(
            row["cooperation"]["model"].as_str(),
            Some("sponsor" | "cps")
        ) {
            row["badge"] = json!("合作推广");
        }
        channels.sort_by_key(|channel| channel["key"] != row["action"]["channel"]);
        let mut value = json!({"id":row["id"],"school_id":row["school_id"],"title":row["title"],"subtitle":row["subtitle"],"badge":row["badge"],"image_url":format!("/api/v1/schools/{scope}/operation-services/{}/media/{image}",row["id"].as_str().unwrap_or("")),"category_id":row["category_id"],"category_name":row["category_name"],"cooperation_id":row["cooperation_id"],"featured":row["featured"],"sort_order":row["sort_order"],"starts_at":row["starts_at"],"ends_at":row["ends_at"],"action":row["action"],"channels":channels,"disclosure":disclosure,"cooperation":if row["cooperation"].is_object(){json!({"name":row["cooperation"]["name"],"model":row["cooperation"]["model"],"disclosure":row["cooperation"]["disclosure"]})}else{Value::Null},"revision":row["revision"],"override_revision":row["override_revision"]});
        if preview {
            value["channels"] = json!([]);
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

pub(crate) async fn home_catalog(tx: &mut Transaction<'_, Postgres>, scope: Uuid) -> Result<Value> {
    revision(tx, None, false).await?;
    revision(tx, Some(scope), false).await?;
    sqlx::query("SELECT id FROM operation_config_revisions WHERE id=ANY($1) ORDER BY id FOR SHARE")
        .bind(vec![Uuid::nil(), scope])
        .fetch_all(&mut **tx)
        .await?;
    let shortcuts: Vec<Value> = select(tx, scope, Utc::now(), false)
        .await?
        .into_iter()
        .filter(|value| value["featured"] == true)
        .take(8)
        .collect();
    let categories:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name) FROM operation_service_categories WHERE active AND (school_id IS NULL OR school_id=$1) ORDER BY sort_order DESC,id").bind(scope).fetch_all(&mut **tx).await?;
    Ok(json!({"shortcuts":shortcuts,"categories":categories,"token":token(tx,Some(scope)).await?}))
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
    auth(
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
    let rows = select(tx, scope, query.at.unwrap_or_else(Utc::now), preview).await?;
    let categories:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',id,'name',name) FROM operation_service_categories WHERE active AND (school_id IS NULL OR school_id=$1) ORDER BY sort_order DESC,id").bind(scope).fetch_all(&mut **tx).await?;
    let search = query.search.as_deref().unwrap_or("").to_lowercase();
    let all: Vec<_> = rows
        .into_iter()
        .filter(|value| {
            (query.category_id.is_none() || value["category_id"] == json!(query.category_id))
                && (value["title"]
                    .as_str()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&search)
                    || value["subtitle"]
                        .as_str()
                        .unwrap_or("")
                        .to_lowercase()
                        .contains(&search))
        })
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
        json!({"id":"current","server_time":Utc::now(),"token":token(tx,Some(scope)).await?,"featured":featured,"items":items,"categories":categories,"has_more":more,"preview":preview}),
    )
}

pub(super) async fn detail(context: CommandContext<'_, '_>, id: Uuid) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth(tx, actor, Some(scope), "member").await?;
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
    auth(tx, actor, Some(scope), "member").await?;
    let mut result = selected(tx, scope, id).await?;
    if let Some(version) = version {
        require(
            result["action"]["version_id"] == version.to_string(),
            "服务目标版本已变化，请刷新",
        )?;
    }
    if let Some(channel) = channel {
        require(
            result["channels"]
                .as_array()
                .is_some_and(|items| items.iter().any(|item| item["key"] == channel)),
            "服务渠道已不可用",
        )?;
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
) -> Result<Value> {
    let CommandContext {
        repository,
        tx,
        actor,
        scope,
        ..
    } = context;
    let scope = school(scope)?;
    auth(tx, actor, Some(scope), "member").await?;
    selected(tx, scope, id).await?;
    let asset = if let Some(channel) = channel {
        let version: Uuid =
            sqlx::query_scalar("SELECT target_version_id FROM operation_resources WHERE id=$1")
                .bind(id)
                .fetch_one(&mut **tx)
                .await?;
        require(expected_version == Some(version), "二维码目标版本已变化")?;
        let config = channel_config(tx, version).await?;
        match config
            .channels
            .into_iter()
            .find(|item| item.key == channel)
            .map(|item| item.action)
        {
            Some(ChannelAction::QrCode { asset_id }) => asset_id,
            _ => return Err(Error::NotFound),
        }
    } else {
        let reference:Value=sqlx::query_scalar("SELECT coalesce(o.presentation->'image_ref',r.image_ref) FROM operation_resources r LEFT JOIN school_shortcut_overrides o ON o.resource_id=r.id AND o.school_id=$2 WHERE r.id=$1").bind(id).bind(scope).fetch_one(&mut **tx).await?;
        crate::business::uuid(&reference, "id")?
    };
    require(asset == expected_asset, "服务素材已变化")?;
    let (mime, bytes) = crate::media::south::adapter::postgres::Repository(
        repository.0.clone(),
        repository.1.clone(),
    )
    .read(asset)
    .await?;
    Ok(json!({"mime":mime,"bytes":bytes}))
}
