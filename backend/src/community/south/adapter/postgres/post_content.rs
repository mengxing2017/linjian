//! Shared content writes for the forum, management and atomic imports.
use super::decisions;
use crate::{
    business::{Actor, Error, Result, require},
    community::domain::{PostInput, post_tags},
};
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;
pub(super) async fn validate(
    tx: &mut Transaction<'_, Postgres>,
    s: Uuid,
    a: &Actor,
    current_post: Option<Uuid>,
    v: &PostInput,
) -> Result<()> {
    validate_content(tx, s, a, current_post, v)
        .await
        .map(|_| ())
}
async fn validate_content(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    actor: &Actor,
    current_post: Option<Uuid>,
    input: &PostInput,
) -> Result<Vec<String>> {
    input.validate(school)?;
    let mut selected = std::collections::HashSet::new();
    let mut candidate_names = Vec::new();
    for id in &input.candidate_tag_ids {
        require(selected.insert(id), "候选标签重复")?;
    }
    let candidates: Vec<(Uuid, String)> = if input.candidate_tag_ids.is_empty() {
        Vec::new()
    } else {
        sqlx::query_as("SELECT id,name FROM home_menu_tags WHERE school_id=$1 AND id=ANY($2) AND deleted_at IS NULL AND source_type='admin' AND enable_status='enabled' AND menu_status IN ('shown','hot') ORDER BY id FOR SHARE")
            .bind(school).bind(&input.candidate_tag_ids).fetch_all(&mut **tx).await?
    };
    for id in &input.candidate_tag_ids {
        let name = candidates
            .iter()
            .find(|(candidate, _)| candidate == id)
            .map(|(_, name)| name.clone())
            .ok_or_else(|| Error::Invalid("候选标签已失效，请重新选择".into()))?;
        require(
            input.tags.iter().any(|tag| tag.trim() == name),
            "候选标签与提交名称不一致",
        )?;
        candidate_names.push(name);
    }
    let mut assets = input.image_asset_ids.clone();
    assets.sort();
    if !assets.is_empty() || current_post.is_some() {
        sqlx::query("SELECT id FROM file_assets WHERE id=ANY($1) OR id IN (SELECT asset_id FROM post_images WHERE post_id=$2) ORDER BY id FOR UPDATE")
            .bind(&assets).bind(current_post).fetch_all(&mut **tx).await?;
    }
    for id in &input.image_asset_ids {
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM file_assets f WHERE f.id=$2 AND f.school_id=$1 AND f.purpose='post_image' AND f.state='ready' AND (f.owner_id=$3 OR EXISTS(SELECT 1 FROM file_asset_references r WHERE r.asset_id=f.id AND r.object_type='posts' AND r.object_id=$4)) AND ((NOT f.ever_bound AND f.expires_at>now()) OR EXISTS(SELECT 1 FROM file_asset_references r WHERE r.asset_id=f.id) OR EXISTS(SELECT 1 FROM file_asset_leases l WHERE l.asset_id=f.id AND l.owner_id=$3 AND l.expires_at>now())))"
        ).bind(school).bind(id).bind(actor.id).bind(current_post).fetch_one(&mut **tx).await?;
        require(exists, "图片不存在或属于其他学校")?;
    }
    let words: Vec<String> = sqlx::query_scalar(
        "SELECT word FROM blocked_words WHERE (school_id=$1 OR school_id IS NULL) AND active",
    )
    .bind(school)
    .fetch_all(&mut **tx)
    .await?;
    let content = format!("{} {}", input.title, input.content).to_lowercase();
    require(
        !words
            .iter()
            .any(|word| content.contains(&word.to_lowercase())),
        "内容包含禁止发布的词语",
    )?;
    Ok(candidate_names)
}
pub(super) async fn create(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Uuid,
    v: PostInput,
) -> Result<Value> {
    let v = v.normalized()?;
    let candidates = validate_content(tx, s, a, None, &v).await?;
    if !a.is_admin_browser() {
        post_tags::validate_selection(&v.tags, &candidates, &[])?;
    }
    let policy = decisions::policy(tx, s, false).await?;
    let id = Uuid::now_v7();
    sqlx::query("INSERT INTO posts(id,school_id,author_id,title,content,image_digest,tags,audit_status,created_via,source_projection,audience) VALUES($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10)")
 .bind(id).bind(s).bind(a.id).bind(v.title.trim()).bind(v.content.trim()).bind(image_key(&v.image_asset_ids)).bind(json!(v.tags))
 .bind(if a.is_admin_browser() {"web"} else {"miniapp"}).bind("message_v1").bind(v.audience.unwrap_or_default().as_str()).execute(&mut **tx).await?;
    replace_images(tx, s, id, &v.image_asset_ids).await?;
    let item: Value = sqlx::query_scalar("UPDATE posts SET image_digest=image_digest WHERE id=$1 RETURNING linjian_post_document(posts)")
        .bind(id).fetch_one(&mut **tx).await?;
    let item = decisions::automatically_approve(tx, item, policy).await?;
    crate::audit::south::adapter::postgres::record(
        tx,
        a,
        s,
        "post.create",
        id,
        json!({"audit_status":item["audit_status"]}),
    )
    .await?;
    Ok(item)
}
pub(super) async fn update(
    tx: &mut Transaction<'_, Postgres>,
    a: &Actor,
    s: Uuid,
    id: Uuid,
    v: PostInput,
) -> Result<Value> {
    let v = v.normalized()?;
    let current:Value=sqlx::query_scalar("SELECT linjian_post_document(p) FROM posts p WHERE school_id=$1 AND id=$2 AND revision=$3 AND visibility<>'deleted' AND (author_id=$4 OR $5) FOR UPDATE")
 .bind(s).bind(id).bind(v.revision.unwrap_or(0)).bind(a.id).bind(a.has_permission(s,"content.post.edit")).fetch_optional(&mut **tx).await?.ok_or(Error::Conflict)?;
    let audience = v
        .audience
        .map(|value| value.as_str())
        .unwrap_or(current["audience"].as_str().ok_or(Error::Unavailable)?);
    if audience != current["audience"].as_str().ok_or(Error::Unavailable)?
        && current["author_id"] != a.id.to_string()
    {
        return Err(Error::Forbidden);
    }
    let candidates = validate_content(tx, s, a, Some(id), &v).await?;
    if !a.is_admin_browser() {
        let retained: Vec<String> = serde_json::from_value(current["tags"].clone())
            .map_err(|error| Error::Database(error.to_string()))?;
        post_tags::validate_selection(&v.tags, &candidates, &retained)?;
    }
    if current["title"] == v.title.trim()
        && current["content"] == v.content.trim()
        && current["image_asset_ids"] == json!(v.image_asset_ids)
        && current["tags"] == json!(v.tags)
    {
        if current["audience"] != audience {
            return super::post_commands::change_audience(tx, a, s, id, &current, audience).await;
        }
        return Ok(current);
    }
    let policy = decisions::policy(tx, s, false).await?;
    replace_images(tx, s, id, &v.image_asset_ids).await?;
    let item=sqlx::query_scalar("UPDATE posts SET title=$3,content=$4,image_digest=$5,tags=$6,audience=$7,audit_status='pending',revision=revision+1,updated_at=now() WHERE school_id=$1 AND id=$2 RETURNING linjian_post_document(posts)")
 .bind(s).bind(id).bind(v.title.trim()).bind(v.content.trim()).bind(image_key(&v.image_asset_ids)).bind(json!(v.tags)).bind(audience).fetch_one(&mut **tx).await?;
    let item = decisions::automatically_approve(tx, item, policy).await?;
    crate::audit::south::adapter::postgres::record(
        tx,
        a,
        s,
        "post.edit",
        id,
        json!({"previous_revision":current["revision"],"revision":item["revision"]}),
    )
    .await?;
    if current["audience"] != audience {
        crate::audit::south::adapter::postgres::record(tx,a,s,"post.audience.change",id,json!({"from":current["audience"],"to":audience,"previous_revision":current["revision"],"revision":item["revision"]})).await?;
    }
    Ok(item)
}

pub(super) fn image_key(ids: &[Uuid]) -> String {
    ids.iter()
        .map(Uuid::to_string)
        .collect::<Vec<_>>()
        .join(",")
}
pub(super) async fn replace_images(
    tx: &mut Transaction<'_, Postgres>,
    school: Uuid,
    post: Uuid,
    ids: &[Uuid],
) -> Result<()> {
    sqlx::query("DELETE FROM post_images WHERE post_id=$1")
        .bind(post)
        .execute(&mut **tx)
        .await?;
    sqlx::query("INSERT INTO post_images(school_id,post_id,asset_id,position) SELECT $1,$2,asset,(ordinal-1)::smallint FROM unnest($3::uuid[]) WITH ORDINALITY AS selected(asset,ordinal)")
        .bind(school).bind(post).bind(ids).execute(&mut **tx).await?;
    Ok(())
}
