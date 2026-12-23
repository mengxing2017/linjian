use super::*;
use crate::operations::domain::{
    home_entries::{Action, Carousel, Change, Command, Config, Entry, icons},
    operation_icons,
    services::decode,
};
use chrono::{DateTime, Utc};

fn inherit_tones(input: &mut Config, before: &Config) {
    for entry in &mut input.items {
        if entry.icon_tone.is_none() {
            entry.icon_tone = before
                .items
                .iter()
                .find(|previous| previous.id == entry.id)
                .and_then(|previous| previous.icon_tone);
        }
    }
}

impl HomeEntryStore for Repository {
    async fn run_home_entries(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        c: crate::operations::domain::home_entries::Command,
    ) -> Result<Value> {
        let mut tx = if c.is_read() {
            read_transaction(&self.0).await?
        } else {
            crate::media::south::adapter::lifecycle::begin(&self.0).await?
        };
        let result = execute(&mut tx, a, s, c).await?;
        tx.commit().await?;
        Ok(result)
    }
    async fn home_entries_image(
        &self,
        actor: &Actor,
        school: Uuid,
        id: Uuid,
        revision: i64,
    ) -> Result<Media> {
        self.download(actor, school, MediaRequest::HomeEntry { id, revision })
            .await
    }
    async fn post_options(
        &self,
        a: &Actor,
        s: Option<Uuid>,
        page: crate::business::Page,
        context: String,
    ) -> Result<Value> {
        let mut tx = read_transaction(&self.0).await?;
        let result = {
            let school = school(s)?;
            match context.as_str() {
                crate::schools::domain::permissions::HOME_ENTRY_READ_CONTEXT => {
                    preview::platform_school_read(&mut tx, a, school).await?;
                }
                "operation.banner.create"
                | "operation.banner.update"
                | "operation.popup.create"
                | "operation.popup.update" => {
                    auth_read(&mut tx, a, s, &context).await?;
                }
                _ => return Err(Error::Forbidden),
            }
            let (limit, offset) = page.fetch_bounds()?;
            let rows: Vec<Value> = sqlx::query_scalar("SELECT jsonb_build_object('id',id,'title',title,'content',content,'images',linjian_post_image_urls(id)) FROM posts WHERE school_id=$1 AND linjian_post_public(posts) AND (title ILIKE $2 OR content ILIKE $2) ORDER BY created_at DESC,id LIMIT $3 OFFSET $4").bind(school).bind(format!("%{}%",page.search.as_deref().unwrap_or(""))).bind(limit).bind(offset).fetch_all(&mut *tx).await?;
            let rows: Vec<Value> = rows
                .into_iter()
                .map(|row| {
                    let post = crate::community::domain::post_text::project(row);
                    json!({"id":post["id"],"display_label":post["display_label"]})
                })
                .collect();
            json!(rows)
        };
        tx.commit().await?;
        Ok(result)
    }
}

pub(super) async fn config(tx: &mut Transaction<'_, Postgres>, school: Uuid) -> Result<Config> {
    let Some((revision, autoplay, interval_seconds, rows)) = sqlx::query_as::<_,(i64,bool,i16,sqlx::types::Json<Vec<Value>>)>("SELECT c.revision,c.autoplay,c.interval_seconds,COALESCE((SELECT jsonb_agg(i.item ORDER BY i.sort_order) FROM operation_home_entry_items i WHERE i.school_id=c.school_id),'[]'::jsonb) FROM operation_home_entry_configs c WHERE c.school_id=$1")
        .bind(school).fetch_optional(&mut **tx).await? else { return Ok(Config::default()); };
    let items = rows.iter().map(decode).collect::<Result<_>>()?;
    Ok(Config {
        revision,
        carousel: Carousel {
            autoplay,
            interval_seconds: interval_seconds as u8,
        },
        items,
    })
}

async fn destination(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    entry: &Entry,
    lock: bool,
) -> Result<Option<Value>> {
    Ok(match &entry.action {
        Action::Image {
            asset_id: Some(asset_id),
            description,
        } => {
            let mut statement = "SELECT f.id FROM file_assets f JOIN operational_media m ON m.id=f.id JOIN accounts owner ON owner.id=f.owner_id WHERE f.id=$1 AND f.school_id=$2 AND m.school_id=$2 AND f.state='ready' AND f.purpose='operation_artwork' AND f.artwork_permission='operation.home_entry.publish' AND owner.lifecycle_state='active'".to_string();
            if lock {
                statement.push_str(" FOR SHARE OF f,m");
            }
            let id = sqlx::query_scalar::<_, Uuid>(sqlx::AssertSqlSafe(statement))
                .bind(asset_id)
                .bind(school)
                .fetch_optional(&mut **tx)
                .await?;
            id.map(|_| json!({"kind":"image","description":description}))
        }
        Action::InternalPage {
            page,
            object_id: Some(id),
        } if page == "post" => {
            let mut statement =
                "SELECT id FROM posts WHERE id=$1 AND school_id=$2 AND linjian_post_public(posts)"
                    .to_string();
            if lock {
                statement.push_str(" FOR SHARE");
            }
            sqlx::query_scalar::<_, Uuid>(sqlx::AssertSqlSafe(statement))
                .bind(id)
                .bind(school)
                .fetch_optional(&mut **tx)
                .await?
                .map(|_| json!({"kind":"internal_page","page":page,"object_id":id}))
        }
        Action::MiniProgram { short_link } if !short_link.is_empty() => {
            Some(json!({"kind":"mini_program","target_title":entry.title}))
        }
        _ => None,
    })
}

pub(super) async fn display(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    config: &Config,
    at: DateTime<Utc>,
    preview: bool,
) -> Result<Value> {
    let mut items = Vec::new();
    for entry in config.items.iter().filter(|entry| entry.scheduled(at)) {
        if let Some(mut action) = destination(tx, school, entry, false).await? {
            if action["kind"] == "image" {
                action["image_url"] = if preview {
                    Value::Null
                } else {
                    json!(format!(
                        "/api/v1/schools/{school}/home-entries/{}/image?revision={}",
                        entry.id, config.revision
                    ))
                };
            }
            items.push(json!({"id":entry.id,"title":entry.title,"icon_key":entry.icon_key,"icon_visual":operation_icons::home(&entry.icon_key, entry.icon_tone.flatten()),"promoted":entry.promoted,"ends_at":entry.ends_at,"action":action}));
        }
    }
    Ok(json!({"id":school,"revision":config.revision,"carousel":config.carousel,"items":items}))
}

async fn management(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    config: Config,
) -> Result<Value> {
    let at = Utc::now();
    let mut statuses = serde_json::Map::new();
    for entry in &config.items {
        let status = if !entry.active {
            "not_displayed"
        } else if entry.ends_at.is_some_and(|end| end <= at) {
            "ended"
        } else if entry.starts_at.is_some_and(|start| at < start) {
            "scheduled"
        } else if destination(tx, school, entry, false).await?.is_some() {
            "displaying"
        } else {
            "unavailable"
        };
        statuses.insert(entry.id.to_string(), json!(status));
    }
    Ok(json!({"id":school,"server_time":at,"config":config,"display_statuses":statuses}))
}

async fn advance(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    actor: &Actor,
    revision: i64,
    carousel: &Carousel,
) -> Result<()> {
    let next = revision.checked_add(1).ok_or(Error::Conflict)?;
    let updated = sqlx::query("INSERT INTO operation_home_entry_configs(school_id,revision,autoplay,interval_seconds,edited_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(school_id) DO UPDATE SET revision=excluded.revision,autoplay=excluded.autoplay,interval_seconds=excluded.interval_seconds,edited_by=excluded.edited_by,updated_at=now() WHERE operation_home_entry_configs.revision=$6")
        .bind(school).bind(next).bind(carousel.autoplay).bind(i16::from(carousel.interval_seconds)).bind(actor.id).bind(revision).execute(&mut **tx).await?;
    if updated.rows_affected() != 1 {
        return Err(Error::Conflict);
    }
    Ok(())
}

async fn validate_entry(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    entry: &mut Entry,
) -> Result<()> {
    entry.validate()?;
    if entry.active && destination(tx, school, entry, true).await?.is_none() {
        return Err(Error::Invalid(format!(
            "入口「{}」的目标不可用",
            entry.title
        )));
    }
    Ok(())
}

async fn update_entry(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    entry: &Entry,
) -> Result<()> {
    sqlx::query("UPDATE operation_home_entry_items SET item=$3 WHERE school_id=$1 AND id=$2")
        .bind(school)
        .bind(entry.id)
        .bind(json!(entry))
        .execute(&mut **tx)
        .await?;
    Ok(())
}

async fn change_config(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
    revision: i64,
    change: Change,
) -> Result<Value> {
    preview::platform_school_write(tx, actor, school).await?;
    require(revision >= 0, "版本无效")?;
    let current: Option<i64> = sqlx::query_scalar(
        "SELECT revision FROM operation_home_entry_configs WHERE school_id=$1 FOR UPDATE",
    )
    .bind(school)
    .fetch_optional(&mut **tx)
    .await?;
    let before = config(tx, school).await?;
    if current.unwrap_or_default() != revision || before.revision != revision {
        return Err(Error::Conflict);
    }
    let find = |id| {
        before
            .items
            .iter()
            .find(|entry| entry.id == id)
            .ok_or(Error::NotFound)
    };
    if let Change::Status(id, active) = &change
        && find(*id)?.active == *active
    {
        return management(tx, school, before).await;
    }
    let carousel = if let Change::Carousel(ref carousel) = change {
        carousel
    } else {
        &before.carousel
    };
    carousel.validate()?;
    advance(tx, school, actor, revision, carousel).await?;
    let (action, object, detail) = match change {
        Change::Create(mut entry) => {
            require(before.items.len() < 100, "快捷入口数量不能超过 100 条")?;
            require(find(entry.id).is_err(), "入口编号重复")?;
            entry.active = false;
            entry.validate()?;
            sqlx::query("INSERT INTO operation_home_entry_items(school_id,id,sort_order,item) SELECT $1,$2,COALESCE(MAX(sort_order)+1,0),$3 FROM operation_home_entry_items WHERE school_id=$1")
                .bind(school).bind(entry.id).bind(json!(entry)).execute(&mut **tx).await?;
            (
                "operation.home_entry.create",
                entry.id,
                json!({"after":entry}),
            )
        }
        Change::Edit(id, mut entry) => {
            let previous = find(id)?;
            require(entry.id == id, "入口编号与请求路径不一致")?;
            entry.active = previous.active;
            entry.icon_tone = entry.icon_tone.or(previous.icon_tone);
            validate_entry(tx, school, &mut entry).await?;
            update_entry(tx, school, &entry).await?;
            (
                "operation.home_entry.edit",
                id,
                json!({"before":previous,"after":entry}),
            )
        }
        Change::Status(id, active) => {
            let previous = find(id)?;
            let mut entry = previous.clone();
            entry.active = active;
            if active {
                require(
                    entry.ends_at.is_none_or(|end| end > Utc::now()),
                    "请先更新已结束的展示时间",
                )?;
                validate_entry(tx, school, &mut entry).await?;
            }
            update_entry(tx, school, &entry).await?;
            (
                if active {
                    "operation.home_entry.enable"
                } else {
                    "operation.home_entry.stop"
                },
                id,
                json!({"before":previous.active,"after":active}),
            )
        }
        Change::Delete(id) => {
            let previous = find(id)?;
            require(!previous.active, "请先停止入口再删除")?;
            sqlx::query("DELETE FROM operation_home_entry_items WHERE school_id=$1 AND id=$2")
                .bind(school)
                .bind(id)
                .execute(&mut **tx)
                .await?;
            (
                "operation.home_entry.delete",
                id,
                json!({"before":previous}),
            )
        }
        Change::Order(ids) => {
            let previous: Vec<_> = before.items.iter().map(|entry| entry.id).collect();
            require(
                ids.len() == previous.len()
                    && ids.iter().collect::<std::collections::HashSet<_>>()
                        == previous.iter().collect(),
                "排序必须包含当前学校的全部入口，且不能重复",
            )?;
            sqlx::query("UPDATE operation_home_entry_items SET sort_order=sort_order+(SELECT COALESCE(MAX(sort_order)+1,0) FROM operation_home_entry_items WHERE school_id=$1) WHERE school_id=$1")
                .bind(school).execute(&mut **tx).await?;
            sqlx::query("UPDATE operation_home_entry_items AS item SET sort_order=(ordered.position-1)::integer FROM unnest($2::uuid[]) WITH ORDINALITY AS ordered(id,position) WHERE item.school_id=$1 AND item.id=ordered.id")
                .bind(school).bind(&ids).execute(&mut **tx).await?;
            (
                "operation.home_entry.order",
                school,
                json!({"before":previous,"after":ids}),
            )
        }
        Change::Carousel(carousel) => (
            "operation.home_entry.carousel",
            school,
            json!({"before":before.carousel,"after":carousel}),
        ),
    };
    let after = config(tx, school).await?;
    audit(
        tx,
        actor,
        Some(school),
        action,
        object,
        json!({"revision":after.revision,"change":detail}),
    )
    .await?;
    management(tx, school, after).await
}

async fn current_entry(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    id: Uuid,
    revision: i64,
) -> Result<Entry> {
    let row: Value = sqlx::query_scalar("SELECT i.item FROM operation_home_entry_items i JOIN operation_home_entry_configs c USING(school_id) WHERE i.school_id=$1 AND i.id=$2 AND c.revision=$3")
        .bind(school).bind(id).bind(revision).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    let entry: Entry = decode(&row)?;
    if !entry.scheduled(Utc::now()) {
        return Err(Error::NotFound);
    }
    Ok(entry)
}

pub(super) async fn image(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    school: Uuid,
    id: Uuid,
    revision: i64,
) -> Result<Uuid> {
    auth_read(tx, actor, Some(school), "member").await?;
    let entry = current_entry(tx, school, id, revision).await?;
    let Action::Image {
        asset_id: Some(asset_id),
        ..
    } = &entry.action
    else {
        return Err(Error::NotFound);
    };
    destination(tx, school, &entry, false)
        .await?
        .ok_or(Error::NotFound)?;
    Ok(*asset_id)
}

pub(super) async fn execute(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    command: Command,
) -> Result<Value> {
    let school = school(scope)?;
    match command {
        Command::Read => {
            preview::platform_school_read(tx, actor, school).await?;
            let current = config(tx, school).await?;
            management(tx, school, current).await
        }
        Command::Change { revision, change } => {
            change_config(tx, actor, school, revision, change).await
        }
        Command::Publish(mut input) => {
            preview::platform_school_write(tx, actor, school).await?;
            let before = config(tx, school).await?;
            if before.revision != input.revision {
                return Err(Error::Conflict);
            }
            inherit_tones(&mut input, &before);
            for entry in input.items.iter().filter(|entry| entry.active) {
                if destination(tx, school, entry, true).await?.is_none() {
                    return Err(Error::Invalid(format!(
                        "入口「{}」的目标不可用",
                        entry.title
                    )));
                }
            }
            let revision = input.revision.checked_add(1).ok_or(Error::Conflict)?;
            advance(tx, school, actor, input.revision, &input.carousel).await?;
            sqlx::query("DELETE FROM operation_home_entry_items WHERE school_id=$1")
                .bind(school)
                .execute(&mut **tx)
                .await?;
            for (order, entry) in input.items.iter().enumerate() {
                sqlx::query("INSERT INTO operation_home_entry_items(school_id,id,sort_order,item) VALUES($1,$2,$3,$4)")
                    .bind(school).bind(entry.id).bind(order as i32).bind(json!(entry)).execute(&mut **tx).await?;
            }
            let published = Config { revision, ..input };
            audit(
                tx,
                actor,
                scope,
                "operation.home_entry.publish",
                school,
                json!({"before":before,"after":published}),
            )
            .await?;
            management(tx, school, published).await
        }
        Command::Preview(mut preview) => {
            super::preview::platform_school_read(tx, actor, school).await?;
            inherit_tones(&mut preview.config, &config(tx, school).await?);
            display(tx, school, &preview.config, preview.at, true).await
        }
        Command::Icons => {
            preview::platform_school_read(tx, actor, school).await?;
            let items: Vec<_> = icons()
                .map(|icon| {
                    let mut value = json!(icon);
                    value["icon_visual"] = json!(operation_icons::home(icon.key, None));
                    value
                })
                .collect();
            Ok(json!({"id":school,"items":items}))
        }
        Command::Resolve { id, revision } => {
            auth_read(tx, actor, scope, "member").await?;
            let entry = current_entry(tx, school, id, revision).await?;
            let Action::MiniProgram { short_link } = entry.action else {
                return Err(Error::NotFound);
            };
            Ok(
                json!({"id":id,"action":{"kind":"mini_program","target_title":entry.title,"short_link":short_link}}),
            )
        }
    }
}
