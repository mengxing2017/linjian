use super::*;
use crate::operations::domain::{
    home_entries::{Action, Carousel, Command, Config, Entry, icons},
    operation_icons,
    services::decode,
};
use chrono::{DateTime, Utc};

const READ: &str = "operation.home_entry.read";
const PUBLISH: &str = "operation.home_entry.publish";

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
    action: &Action,
    lock: bool,
    targets: &[(Uuid, String, String)],
) -> Result<Option<Value>> {
    Ok(match action {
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
        Action::InternalPage { page, object_id } => {
            if let Some(id) = object_id {
                let mut statement = "SELECT id FROM posts WHERE id=$1 AND school_id=$2 AND linjian_post_public(posts)".to_string();
                if lock {
                    statement.push_str(" FOR SHARE");
                }
                if sqlx::query_scalar::<_, Uuid>(sqlx::AssertSqlSafe(statement))
                    .bind(id)
                    .bind(school)
                    .fetch_optional(&mut **tx)
                    .await?
                    .is_none()
                {
                    return Ok(None);
                }
            }
            Some(json!({"kind":"internal_page","page":page,"object_id":object_id}))
        }
        Action::MiniProgram {
            version_id: Some(version_id),
        } => targets.iter().find(|(id, _, _)| id == version_id)
            .map(|(_,title,short_link)| json!({"kind":"mini_program","target_title":title,"short_link":short_link})),
        _ => None,
    })
}

async fn service_targets(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    entries: &[Entry],
    at: DateTime<Utc>,
) -> Result<Vec<(Uuid, String, String)>> {
    if entries.iter().any(|entry| {
        entry.active
            && matches!(
                entry.action,
                Action::MiniProgram {
                    version_id: Some(_)
                }
            )
    }) {
        services::external_targets(tx, school, at).await
    } else {
        Ok(Vec::new())
    }
}

pub(super) async fn display(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    config: &Config,
    at: DateTime<Utc>,
    preview: bool,
) -> Result<Value> {
    let mut items = Vec::new();
    let targets = service_targets(tx, school, &config.items, at).await?;
    for entry in config.items.iter().filter(|entry| entry.scheduled(at)) {
        if let Some(mut action) = destination(tx, school, &entry.action, false, &targets).await? {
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
            if action["kind"] == "mini_program" {
                action
                    .as_object_mut()
                    .expect("projected action")
                    .remove("short_link");
            }
            items.push(json!({"id":entry.id,"title":entry.title,"icon_key":entry.icon_key,"icon_visual":operation_icons::home(&entry.icon_key, entry.icon_tone.flatten()),"promoted":entry.promoted,"ends_at":entry.ends_at,"action":action}));
        }
    }
    Ok(json!({"id":school,"revision":config.revision,"carousel":config.carousel,"items":items}))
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
    destination(tx, school, &entry.action, false, &[])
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
            auth_read(tx, actor, scope, READ).await?;
            Ok(json!({"id":school,"server_time":Utc::now(),"config":config(tx,school).await?}))
        }
        Command::Publish(mut input) => {
            auth(tx, actor, scope, READ).await?;
            auth(tx, actor, scope, PUBLISH).await?;
            let before = config(tx, school).await?;
            if before.revision != input.revision {
                return Err(Error::Conflict);
            }
            inherit_tones(&mut input, &before);
            if input.items.iter().any(|entry| {
                entry.active
                    && matches!(
                        entry.action,
                        Action::MiniProgram {
                            version_id: Some(_)
                        }
                    )
            }) {
                services::lock_configuration(tx).await?;
            }
            let targets = service_targets(tx, school, &input.items, Utc::now()).await?;
            for entry in input.items.iter().filter(|entry| entry.active) {
                if destination(tx, school, &entry.action, true, &targets)
                    .await?
                    .is_none()
                {
                    return Err(Error::Invalid(format!(
                        "入口「{}」的目标不可用",
                        entry.title
                    )));
                }
            }
            let revision = input.revision.checked_add(1).ok_or(Error::Conflict)?;
            let updated = sqlx::query("INSERT INTO operation_home_entry_configs(school_id,revision,autoplay,interval_seconds,edited_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(school_id) DO UPDATE SET revision=excluded.revision,autoplay=excluded.autoplay,interval_seconds=excluded.interval_seconds,edited_by=excluded.edited_by,updated_at=now() WHERE operation_home_entry_configs.revision=$6")
                .bind(school).bind(revision).bind(input.carousel.autoplay).bind(i16::from(input.carousel.interval_seconds)).bind(actor.id).bind(input.revision).execute(&mut **tx).await?;
            if updated.rows_affected() != 1 {
                return Err(Error::Conflict);
            }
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
            Ok(json!({"id":school,"server_time":Utc::now(),"config":published}))
        }
        Command::Preview(mut preview) => {
            auth_read(tx, actor, scope, READ).await?;
            inherit_tones(&mut preview.config, &config(tx, school).await?);
            display(tx, school, &preview.config, preview.at, true).await
        }
        Command::Icons => {
            auth_read(tx, actor, scope, READ).await?;
            let items: Vec<_> = icons()
                .map(|icon| {
                    let mut value = json!(icon);
                    value["icon_visual"] = json!(operation_icons::home(icon.key, None));
                    value
                })
                .collect();
            Ok(json!({"id":school,"items":items}))
        }
        Command::Targets => {
            auth_read(tx, actor, scope, READ).await?;
            let mut rows = services::external_targets(tx, school, Utc::now()).await?;
            rows.sort_by(|left, right| (&left.1, left.0).cmp(&(&right.1, right.0)));
            Ok(
                json!({"id":school,"items":rows.into_iter().map(|(id,title,_)| json!({"id":id,"title":title})).collect::<Vec<_>>() }),
            )
        }
        Command::Resolve { id, revision } => {
            auth_read(tx, actor, scope, "member").await?;
            let entry = current_entry(tx, school, id, revision).await?;
            if !matches!(&entry.action, Action::MiniProgram { .. }) {
                return Err(Error::NotFound);
            }
            let targets =
                service_targets(tx, school, std::slice::from_ref(&entry), Utc::now()).await?;
            let action = destination(tx, school, &entry.action, false, &targets)
                .await?
                .ok_or(Error::NotFound)?;
            Ok(json!({"id":id,"action":action}))
        }
    }
}
