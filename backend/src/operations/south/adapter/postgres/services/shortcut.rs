use super::*;

pub(super) async fn validate_shortcut(
    tx: &mut Transaction<'_, Postgres>,
    scope: Option<Uuid>,
    action: &ShortcutAction,
) -> Result<()> {
    action.validate_target()?;
    if let ShortcutAction::InternalPage { object_id, .. } = action {
        let school = scope.ok_or_else(|| Error::Invalid("平台服务入口不能引用学校帖子".into()))?;
        let post = sqlx::query("SELECT id FROM posts WHERE id=$1 AND school_id=$2 AND linjian_post_public(posts) FOR SHARE")
            .bind(object_id).bind(school).fetch_optional(&mut **tx).await?;
        require(post.is_some(), "请选择本校公开帖子")?;
    }
    Ok(())
}

pub(super) async fn write_shortcut(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    object: Uuid,
    value: &ShortcutInput,
) -> Result<()> {
    let external = match &value.action {
        ShortcutAction::External { config } => Some(json!(config)),
        _ => None,
    };
    let current: Option<(Uuid, Value)> = sqlx::query_as("SELECT v.id,v.config FROM operation_resources r JOIN operation_entry_versions v ON v.id=r.target_version_id AND v.entry_id=r.id WHERE r.id=$1 AND v.state='ready'")
        .bind(object).fetch_optional(&mut **tx).await?;
    let unchanged = external
        .as_ref()
        .zip(current.as_ref())
        .is_some_and(|(config, (_, previous))| config == previous);
    if let Some((version, _)) = current.as_ref().filter(|_| !unchanged) {
        sqlx::query("UPDATE operation_entry_versions SET state='superseded',revision=revision+1 WHERE id=$1")
            .bind(version).execute(&mut **tx).await?;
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
    let mut image_ref = json!(value.image_ref);
    if let Some(tone) = value.icon_tone.flatten() {
        image_ref["tone"] = json!(tone);
    }
    sqlx::query("INSERT INTO operation_resources(id,school_id,kind,title,subtitle,badge,image_ref,note,action,target_version_id,active,featured,sort_order,starts_at,ends_at,category_tag_id) VALUES($1,$2,'shortcut',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT(id) DO UPDATE SET title=$3,subtitle=$4,badge=$5,image_ref=$6,note=$7,action=$8,target_version_id=$9,active=$10,featured=$11,sort_order=$12,starts_at=$13,ends_at=$14,category_tag_id=$15,revision=operation_resources.revision+1")
        .bind(object).bind(scope).bind(&value.title).bind(&value.subtitle).bind(&value.badge).bind(image_ref).bind(&value.note).bind(action).bind(previous).bind(value.active).bind(value.featured).bind(value.sort_order).bind(value.starts_at).bind(value.ends_at).bind(value.category_tag_id).execute(&mut **tx).await?;
    if let Some(config) = external.filter(|_| !unchanged) {
        let version = Uuid::now_v7();
        sqlx::query("INSERT INTO operation_entry_versions(id,entry_id,config,state,creator_id,version_number,content_digest) SELECT $1,$2,$3,'ready',$4,coalesce(max(version_number),0)+1,$5 FROM operation_entry_versions WHERE entry_id=$2")
            .bind(version).bind(object).bind(&config).bind(actor.id).bind(crate::business::hash(&config.to_string())).execute(&mut **tx).await?;
        sqlx::query("UPDATE operation_resources SET target_version_id=$2 WHERE id=$1")
            .bind(object)
            .bind(version)
            .execute(&mut **tx)
            .await?;
    }
    Ok(())
}
