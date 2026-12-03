use super::*;
use futures_util::TryStreamExt;

pub(super) fn report_page(mut report: Value, page: Page) -> Result<Value> {
    let (size, offset) = page.bounds()?;
    let all = report["rows"].as_array().ok_or(Error::Unavailable)?;
    let total = all.len();
    let rows: Vec<Value> = all
        .iter()
        .skip(offset as usize)
        .take(size as usize)
        .cloned()
        .collect();
    report["rows"] = json!(rows);
    report["pagination"] = json!({"page":page.page.unwrap_or(1),"size":size,"total":total});
    Ok(report)
}

pub(super) async fn report(
    tx: &mut Transaction<'_, Postgres>,
    actor: &Actor,
    scope: Option<Uuid>,
    input: ReportInput,
) -> Result<Value> {
    if scope.is_none() {
        actor.platform()?;
    }
    auth(tx, actor, scope, "operation.report.read").await?;
    let admitted: bool = sqlx::query_scalar("SELECT pg_try_advisory_xact_lock(78234610247)")
        .fetch_one(&mut **tx)
        .await?;
    if !admitted {
        return Err(Error::RateLimited);
    }
    let (total, owned): (i64, i64) = sqlx::query_as("SELECT count(*),count(*) FILTER (WHERE actor_id=$1) FROM operation_report_snapshots WHERE expires_at>now()")
        .bind(actor.id).fetch_one(&mut **tx).await?;
    if total >= 100 || owned >= 5 {
        return Err(Error::RateLimited);
    }
    let schools = if let Some(school) = scope {
        require(
            input.school_ids.is_empty() || input.school_ids.iter().all(|value| *value == school),
            "仅可查询当前学校",
        )?;
        Some(vec![school])
    } else if input.school_ids.is_empty() {
        None
    } else {
        Some(input.school_ids.clone())
    };
    let mut result=sqlx::query_scalar::<_,Value>("SELECT to_jsonb(m)||jsonb_build_object('unreported',greatest(0,clicks-api_success-cancel-fail-copy_success-qr_displayed),'ctr',CASE WHEN views=0 THEN NULL ELSE clicks::numeric/views END) FROM operation_daily_metrics m WHERE ($1::uuid[] IS NULL OR school_id=ANY($1)) AND day>=($2 AT TIME ZONE 'Asia/Shanghai')::date AND day<($3 AT TIME ZONE 'Asia/Shanghai')::date AND ($4::uuid IS NULL OR resource_id=$4) AND ($5::text IS NULL OR target_version=$5) AND ($6::text IS NULL OR dimensions->>'cooperation_id'=$6) AND ($7::text IS NULL OR dimensions->>'placement'=$7) AND ($8::text IS NULL OR channel=$8) AND ($9::text IS NULL OR dimensions->>'partner_id'=$9) ORDER BY day,school_id,resource_id,channel LIMIT 50001").bind(&schools).bind(input.starts_at).bind(input.ends_at).bind(input.resource_id).bind(input.target_version_id.map(|id|id.to_string())).bind(input.cooperation_id.map(|id|id.to_string())).bind(&input.placement).bind(&input.channel).bind(input.partner_id.map(|id|id.to_string())).fetch(&mut **tx);
    let mut rows = Vec::new();
    let mut row_bytes = 0usize;
    while let Some(row) = result.try_next().await? {
        require(rows.len() < 50000, "报表超过五万行，请缩小范围")?;
        let encoded = serde_json::to_vec(&row).map_err(|_| Error::Unavailable)?;
        row_bytes = row_bytes.saturating_add(encoded.len());
        require(row_bytes <= 8 * 1024 * 1024, "报表超过八 MiB，请缩小范围")?;
        rows.push(row);
    }
    drop(result);
    for row in &mut rows {
        let count = |key: &str| row[key].as_i64().unwrap_or(0);
        let terminal = count("api_success")
            + count("cancel")
            + count("fail")
            + count("copy_success")
            + count("qr_displayed");
        let navigation = matches!(
            row["dimensions"]["channel_kind"].as_str(),
            Some("mini_program" | "web_view")
        );
        let successes = count("api_success") + count("copy_success") + count("qr_displayed");
        let cancellations = count("cancel");
        let loaded = count("webview_loaded");
        let load_terminal = loaded + count("webview_failed");
        row["success_rate"] = if terminal > 0 {
            json!(successes as f64 / terminal as f64)
        } else {
            Value::Null
        };
        row["cancel_rate"] = if navigation && terminal > 0 {
            json!(cancellations as f64 / terminal as f64)
        } else {
            Value::Null
        };
        row["webview_load_rate"] = if load_terminal > 0 {
            json!(loaded as f64 / load_terminal as f64)
        } else {
            Value::Null
        };
    }
    let mut summary = json!({});
    for field in [
        "views",
        "clicks",
        "api_success",
        "cancel",
        "fail",
        "copy_success",
        "qr_displayed",
        "webview_loaded",
        "webview_failed",
    ] {
        summary[field] = json!(
            rows.iter()
                .map(|row| row[field].as_i64().unwrap_or(0))
                .sum::<i64>()
        );
    }
    let views = summary["views"].as_i64().unwrap_or(0);
    summary["ctr"] = if views > 0 {
        json!(summary["clicks"].as_i64().unwrap_or(0) as f64 / views as f64)
    } else {
        Value::Null
    };
    let mut trends = std::collections::BTreeMap::<String, (i64, i64)>::new();
    for row in &rows {
        let day = row["day"].as_str().unwrap_or("").to_owned();
        let values = trends.entry(day).or_default();
        values.0 += row["views"].as_i64().unwrap_or(0);
        values.1 += row["clicks"].as_i64().unwrap_or(0);
    }
    let trends:Vec<Value>=trends.into_iter().map(|(day,(views,clicks))|json!({"day":day,"views":views,"clicks":clicks,"ctr":if views>0 {Some(clicks as f64/views as f64)}else{None}})).collect();
    let launched_at: DateTime<Utc> =
        sqlx::query_scalar("SELECT created_at FROM application_metadata WHERE singleton")
            .fetch_one(&mut **tx)
            .await?;
    let coverage_from = launched_at.max(Utc::now() - chrono::Duration::days(365));
    let report = json!({"filters":input,"coverage":{"available_from":coverage_from,"requested_from":input.starts_at,"partial":input.starts_at < coverage_from,"notice":"开始记录之前或超过保存期限的数据无法查询；没有记录不代表没有访问"},"starts_at":input.starts_at,"ends_at":input.ends_at,"timezone":"Asia/Shanghai","generated_at":Utc::now(),"retention_days":365,"rows":rows,"summary":summary,"trends":trends,"notice":"按北京时间每天汇总。接口调用成功、链接复制成功或二维码已展示，不代表已成交或服务已完成。"});
    require(
        serde_json::to_vec(&report)
            .map_err(|_| Error::Unavailable)?
            .len()
            <= 8 * 1024 * 1024,
        "报表超过八 MiB，请缩小范围",
    )?;
    let id = Uuid::now_v7();
    sqlx::query(
        "INSERT INTO operation_report_snapshots(id,school_id,actor_id,report) VALUES($1,$2,$3,$4)",
    )
    .bind(id)
    .bind(scope)
    .bind(actor.id)
    .bind(&report)
    .execute(&mut **tx)
    .await?;
    Ok(json!({"id":id,"report":report_page(report,Page::default())?}))
}

pub(super) async fn create_report(
    context: CommandContext<'_, '_>,
    input: ReportInput,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    report(tx, actor, scope, input).await
}

pub(super) async fn read_report(
    context: CommandContext<'_, '_>,
    id: Uuid,
    export: bool,
    page: Page,
) -> Result<Value> {
    let CommandContext {
        tx, actor, scope, ..
    } = context;
    if scope.is_none() {
        actor.platform()?;
    }
    auth_read(
        tx,
        actor,
        scope,
        if export {
            "operation.report.export"
        } else {
            "operation.report.read"
        },
    )
    .await?;
    let (size, offset) = page.bounds()?;
    let value:Value=sqlx::query_scalar("SELECT CASE WHEN $4 THEN report ELSE (report - 'rows') || jsonb_build_object('rows',coalesce((SELECT jsonb_agg(value ORDER BY position) FROM jsonb_array_elements(report->'rows') WITH ORDINALITY AS item(value,position) WHERE position>$5 AND position<=$5+$6),'[]'::jsonb),'pagination',jsonb_build_object('page',$7::bigint,'size',$6::bigint,'total',jsonb_array_length(report->'rows'))) END FROM operation_report_snapshots WHERE id=$1 AND school_id IS NOT DISTINCT FROM $2 AND actor_id=$3 AND expires_at>now()")
        .bind(id).bind(scope).bind(actor.id).bind(export).bind(offset).bind(size).bind(page.page.unwrap_or(1)).fetch_optional(&mut **tx).await?.ok_or(Error::NotFound)?;
    Ok(json!({"id":id,"report":value}))
}
