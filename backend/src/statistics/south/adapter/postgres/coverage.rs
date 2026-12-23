use super::*;

pub(super) async fn coverage(
    tx: &mut Transaction<'_, Postgres>,
    now: DateTime<Utc>,
    retention: i32,
) -> Result<CoverageFacts> {
    let content=sqlx::query_scalar("SELECT min(start_at) FROM statistics_coverage WHERE family='content' AND status='complete' AND end_at IS NULL").fetch_one(&mut **tx).await?;
    let registration=sqlx::query_scalar("SELECT min(start_at) FROM statistics_coverage WHERE family='registration' AND status='complete' AND end_at IS NULL").fetch_one(&mut **tx).await?;
    let unknown_time: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM statistics_registrations WHERE time_quality='unknown')",
    )
    .fetch_one(&mut **tx)
    .await?;
    let verified_activity_start:Option<DateTime<Utc>>=sqlx::query_scalar("SELECT min(start_at) FROM statistics_coverage WHERE family='activity' AND status='complete' AND end_at IS NULL").fetch_one(&mut **tx).await?;
    let retained_from:DateTime<Utc>=sqlx::query_scalar("SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' - make_interval(months=>$1)").bind(retention).fetch_one(&mut **tx).await?;
    let runs=sqlx::query("SELECT started_at,sealed_at,heartbeat_at,closed_at,failed FROM statistics_activity_runs WHERE closed_at IS NULL OR closed_at>=$1 ORDER BY started_at").bind(retained_from).fetch_all(&mut **tx).await?;
    let empty_prefix = if verified_activity_start.is_none() && !unknown_time {
        sqlx::query_scalar::<_, DateTime<Utc>>(
            "WITH first_run AS (
                SELECT coalesce(min(started_at),$1) AS until FROM statistics_activity_runs
             )
             SELECT until FROM first_run
             WHERE EXISTS(SELECT 1 FROM statistics_coverage WHERE family='registration'
                        AND status='complete' AND end_at IS NULL AND reason='fresh_database')
                AND NOT EXISTS(SELECT 1 FROM statistics_coverage WHERE family='registration'
                        AND status<>'complete' AND start_at<until AND coalesce(end_at,$1)>start_at)
                AND NOT EXISTS(SELECT 1 FROM statistics_registrations WHERE registered_at<until)
                AND NOT EXISTS(SELECT 1 FROM miniapp_users u JOIN accounts a ON a.id=u.account_id
                        WHERE a.account_kind='ordinary' AND u.created_at<until)
                AND NOT EXISTS(SELECT 1 FROM statistics_activity_events WHERE occurred_at<until)",
        )
        .bind(now)
        .fetch_optional(&mut **tx)
        .await?
    } else {
        None
    };
    let activity_start = verified_activity_start
        .or_else(|| empty_prefix.map(|_| DateTime::UNIX_EPOCH))
        .map(|start| start.max(retained_from));
    let mut activity_end = empty_prefix;
    let mut live_through = None;
    let mut gaps = Vec::new();
    let mut previous_end = empty_prefix
        .map(|end| end.max(retained_from))
        .or(activity_start);
    for r in runs {
        let start: DateTime<Utc> = r.get("started_at");
        let sealed: DateTime<Utc> = r.get("sealed_at");
        let heartbeat: DateTime<Utc> = r.get("heartbeat_at");
        let closed: Option<DateTime<Utc>> = r.get("closed_at");
        let failed: bool = r.get("failed");
        if let Some(end) = previous_end
            && start > end
        {
            gaps.push((end, start));
        }
        let live = closed.is_none() && heartbeat >= now - Duration::seconds(30);
        let end = closed.unwrap_or(if live {
            now
        } else {
            heartbeat + Duration::seconds(30)
        });
        if failed {
            gaps.push((start, end));
        } else if live {
            let sealed = sealed.min(now);
            live_through =
                Some(live_through.map_or(sealed, |through: DateTime<Utc>| through.min(sealed)));
        } else if sealed < end {
            gaps.push((sealed, end));
        }
        previous_end = Some(previous_end.unwrap_or(end).max(end));
        activity_end = Some(activity_end.unwrap_or(sealed).max(sealed).min(now));
    }
    if let Some(through) = live_through {
        activity_end = Some(through);
    }
    let mut content_gaps = Vec::new();
    let mut registration_gaps = Vec::new();
    for r in sqlx::query("SELECT family,start_at,coalesce(end_at,$1) AS end_at FROM statistics_coverage WHERE status<>'complete'").bind(now).fetch_all(&mut **tx).await?{let interval=(r.get("start_at"),r.get("end_at"));match r.get::<String,_>("family").as_str(){"content"=>content_gaps.push(interval),"registration"=>registration_gaps.push(interval),_=>gaps.push(interval)}}
    Ok(CoverageFacts {
        content,
        registration,
        unknown_time,
        activity_start,
        activity_end,
        live_through,
        gaps,
        content_gaps,
        registration_gaps,
    })
}
