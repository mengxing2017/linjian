use super::*;
use crate::operations::domain::operation_icons;

pub(super) async fn select(
    tx: &mut Transaction<'_, Postgres>,
    scope: Uuid,
    at: DateTime<Utc>,
    preview: bool,
) -> Result<Vec<Value>> {
    let rows: Vec<Value> = sqlx::query_scalar("SELECT to_jsonb(r)||jsonb_build_object('override',coalesce(o.presentation,'{}'::jsonb),'override_revision',coalesce(o.revision,0),'version_state',v.state,'target_config',v.config,'category_tag',CASE WHEN tag.id IS NOT NULL THEN jsonb_build_object('id',tag.id,'name',tag.name,'sort_order',tag.sort_order) END) FROM operation_resources r LEFT JOIN school_shortcut_overrides o ON o.resource_id=r.id AND o.school_id=$1 LEFT JOIN operation_entry_versions v ON v.id=r.target_version_id AND v.entry_id=r.id LEFT JOIN operation_service_tags tag ON tag.id=r.category_tag_id AND NOT tag.archived WHERE r.kind='shortcut' AND r.deleted_at IS NULL AND (r.school_id IS NULL OR r.school_id=$1)").bind(scope).fetch_all(&mut **tx).await?;
    let mut result = Vec::new();
    for mut row in rows {
        let source_active = row["active"] == true;
        if let Some(active) = row["override"]["active"].as_bool() {
            row["active"] = json!(active);
        }
        let mut reason = None;
        if row["action"]["kind"] == "none" {
            reason = Some("未配置入口去向");
        }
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
        if row["action"]["kind"] == "external" {
            if row["version_state"] == "ready"
                && let Ok(config) = decode::<TargetInput>(&row["target_config"])
                && config.mini_program_link().is_some()
                && let Some(version) = row["target_version_id"].as_str()
            {
                let key = "mini_program";
                row["action"] = json!({"kind":"external","version_id":version,"channel":key});
                destination = json!({"key":key,"label":"打开第三方小程序","action":config.action});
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
        if reason.is_some() && !preview {
            continue;
        }
        let mut value = json!({"id":row["id"],"school_id":row["school_id"],"title":row["title"],"subtitle":row["subtitle"],"badge":row["badge"],"icon":row["image_ref"]["name"],"featured":row["featured"],"sort_order":row["sort_order"],"starts_at":row["starts_at"],"ends_at":row["ends_at"],"action":row["action"],"destination":destination,"disclosure":null,"promoted":false,"revision":row["revision"],"override_revision":row["override_revision"]});
        value["icon_visual"] = json!(operation_icons::service(
            row["image_ref"]["name"].as_str().unwrap_or_default(),
            serde_json::from_value(row["image_ref"]["tone"].clone()).unwrap_or_default(),
        ));
        value["category_tag"] = row["category_tag"].clone();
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

pub(in crate::operations::south::adapter::postgres) async fn external_targets(
    tx: &mut Transaction<'_, Postgres>,
    scope: Uuid,
    at: DateTime<Utc>,
) -> Result<Vec<(Uuid, String, String)>> {
    Ok(select(tx, scope, at, false)
        .await?
        .into_iter()
        .filter_map(|entry| {
            Some((
                entry["action"]["version_id"].as_str()?.parse().ok()?,
                entry["title"].as_str()?.to_owned(),
                entry["destination"]["action"]["short_link"]
                    .as_str()?
                    .to_owned(),
            ))
        })
        .collect())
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
        .take(3)
        .map(summary)
        .collect();
    Ok(json!({"shortcuts":shortcuts,"token":token(tx,Some(scope)).await?}))
}

pub(super) async fn catalog(context: CommandContext<'_, '_>, query: CatalogQuery) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    auth_read(tx, actor, Some(scope), "member").await?;
    let rows = select(tx, scope, Utc::now(), false).await?;
    let search = query.search.as_deref().unwrap_or("").to_lowercase();
    let mut all: Vec<_> = rows
        .into_iter()
        .filter(|value| {
            [
                &value["title"],
                &value["subtitle"],
                &value["category_tag"]["name"],
            ]
            .iter()
            .any(|field| {
                field
                    .as_str()
                    .unwrap_or_default()
                    .to_lowercase()
                    .contains(&search)
            })
        })
        .map(summary)
        .collect();
    let featured: Vec<_> = all
        .iter()
        .filter(|value| value["featured"] == true)
        .take(3)
        .cloned()
        .collect();
    sort_by_category(&mut all);
    let (size, offset) = query.page().bounds()?;
    let more = all.len() > ((offset + size) as usize);
    let items: Vec<_> = all
        .into_iter()
        .skip(offset as usize)
        .take(size as usize)
        .collect();
    Ok(
        json!({"id":"current","server_time":Utc::now(),"token":token(tx,Some(scope)).await?,"featured":featured,"items":items,"has_more":more,"preview":false}),
    )
}

fn sort_by_category(items: &mut [Value]) {
    items.sort_by_cached_key(|item| {
        let tag = &item["category_tag"];
        (
            tag.is_null(),
            tag["sort_order"].as_i64(),
            tag["id"].as_str().unwrap_or_default().to_owned(),
        )
    });
}

pub(super) fn visibility_row(row: &Value) -> Value {
    let hidden = &row["hidden_reason"];
    json!({"id":row["id"],"title":row["title"],"revision":row["override_revision"],"visible":hidden.is_null(),"hidden_reason":hidden,"can_change":hidden.is_null() || hidden == "入口已停用"})
}

pub(super) async fn list_visibility(
    context: CommandContext<'_, '_>,
    query: CatalogQuery,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    let scope = school(scope)?;
    manage_auth(tx, actor, Some(scope), false).await?;
    let (size, offset) = query.page().bounds()?;
    let search = query.search.as_deref().unwrap_or("").to_lowercase();
    let mut items: Vec<_> = select(tx, scope, Utc::now(), true)
        .await?
        .into_iter()
        .filter(|row| {
            row["school_id"].is_null()
                && row["title"]
                    .as_str()
                    .unwrap_or("")
                    .to_lowercase()
                    .contains(&search)
        })
        .skip(offset as usize)
        .take(size as usize + 1)
        .map(|row| visibility_row(&row))
        .collect();
    let has_more = items.len() > size as usize;
    items.truncate(size as usize);
    Ok(
        json!({"id":"current","token":token(tx,Some(scope)).await?,"items":items,"has_more":has_more}),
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
        let config: Value = sqlx::query_scalar(
            "SELECT config FROM operation_entry_versions WHERE id=$1 AND state='ready'",
        )
        .bind(version)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(Error::NotFound)?;
        let config: TargetInput = decode(&config)?;
        match config.action {
            ChannelAction::QrCode { asset_id } if channel == "qr_code" => asset_id,
            _ => return Err(Error::NotFound),
        }
    } else {
        return Err(Error::NotFound);
    };
    require(asset == expected_asset, "服务素材已变化")?;
    Ok(asset)
}
