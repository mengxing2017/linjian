use super::*;
use std::collections::BTreeMap;

pub(super) async fn aggregate(
    tx: &mut Transaction<'_, Postgres>,
    windows: &[Window],
    ids: &[Uuid],
    full: bool,
    data: &CoverageFacts,
    scopes: &BTreeMap<String, Vec<Uuid>>,
    view: &str,
) -> Result<Vec<Bucket>> {
    let inputs: Vec<Value> = windows
        .iter()
        .map(|w| {
            let mut value = json!(w);
            value["school_ids"] = json!(scopes.get(&w.key).map(Vec::as_slice).unwrap_or(ids));
            value["full_site"] = json!(full && !scopes.contains_key(&w.key));
            value["content"] = json!(matches!(view, "overview" | "content" | "schools"));
            value["registration"] = json!(matches!(view, "overview" | "registration" | "schools"));
            value["activity"] = json!(matches!(view, "overview" | "activity" | "schools"));
            value["cohort"] = json!(view == "registration");
            value["detail"] = json!(view != "overview");
            value
        })
        .collect();
    let rows: Vec<Value> = sqlx::query_scalar(include_str!("../metrics.sql"))
        .bind(json!(inputs))
        .fetch_all(&mut **tx)
        .await?;
    let mut map: BTreeMap<String, (Metrics, bool, bool)> = rows
        .into_iter()
        .map(|v| {
            Ok((
                v["key"].as_str().ok_or(Error::Unavailable)?.into(),
                (
                    serde_json::from_value(v["metrics"].clone()).map_err(|_| Error::Unavailable)?,
                    v["unknown_assignments"].as_bool().unwrap_or(true),
                    v["unknown_base"].as_bool().unwrap_or(true),
                ),
            ))
        })
        .collect::<Result<_>>()?;
    windows
        .iter()
        .map(|w| {
            let (mut m, unknown, unknown_base) = map.remove(&w.key).ok_or(Error::Unavailable)?;
            let coverage = data.at(
                w,
                full && !scopes.contains_key(&w.key),
                unknown,
                unknown_base,
            );
            // Preserve recorded counts during explicit data gaps, but mask derived
            // metrics and comparisons whose dependencies are incomplete.
            if !coverage.registration_assignment {
                m.registrations = None;
            }
            if !coverage.registration_base {
                m.cumulative_registrations = None;
            }
            if !coverage.registration || !coverage.registration_assignment || !coverage.content {
                m.new_participants = None;
            }
            if !coverage.activity {
                m.active_users = None;
                m.registered_participants = None;
            }
            if w.state == "future" {
                m = Metrics::default();
            }
            let days = ((w.actual_end_at - w.start_at).num_seconds() as f64 / 86400.)
                .ceil()
                .max(1.);
            m.daily_posts = m
                .posts
                .filter(|_| coverage.content)
                .map(|x| (x as f64 / days * 10.).round() / 10.);
            m.daily_comments = m
                .comments
                .filter(|_| coverage.content)
                .map(|x| (x as f64 / days * 10.).round() / 10.);
            m.ratios();
            if view == "overview" {
                m = Metrics {
                    posts: m.posts,
                    miniapp_posts: m.miniapp_posts,
                    web_posts: m.web_posts,
                    seed_posts: m.seed_posts,
                    unknown_posts: m.unknown_posts,
                    comments: m.comments,
                    registrations: m.registrations,
                    active_users: m.active_users,
                    ..Default::default()
                };
            }
            Ok(Bucket {
                window: w.clone(),
                metrics: m,
                coverage,
            })
        })
        .collect()
}
