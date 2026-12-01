use super::{Bucket, Metrics, Window};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Serialize, Deserialize)]
pub struct Change {
    pub current: Option<i64>,
    pub previous: Option<i64>,
    pub delta: Option<i64>,
    pub percent: Option<f64>,
    pub state: String,
}
pub fn change(current: Option<i64>, previous: Option<i64>) -> Change {
    let delta = current.zip(previous).map(|(a, b)| a - b);
    let state = match (current, previous) {
        (Some(a), Some(0)) if a > 0 => "new",
        (Some(0), Some(0)) => "unchanged",
        (Some(_), Some(_)) => "comparable",
        _ => "unavailable",
    };
    let percent = current
        .zip(previous)
        .filter(|(_, b)| *b > 0)
        .map(|(a, b)| ((a - b) as f64 / b as f64 * 1000.).round() / 10.);
    Change {
        current,
        previous,
        delta,
        percent,
        state: state.into(),
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Comparison {
    pub kind: String,
    pub window: Option<Window>,
    pub reason: Option<String>,
    pub metrics: Option<Metrics>,
    pub changes: BTreeMap<String, Change>,
    pub buckets: Vec<Bucket>,
}

pub(crate) fn comparable_metrics(bucket: &Bucket) -> Metrics {
    let mut metrics = bucket.metrics.clone();
    if !bucket.coverage.content {
        metrics.posts = None;
        metrics.miniapp_posts = None;
        metrics.web_posts = None;
        metrics.seed_posts = None;
        metrics.unknown_posts = None;
        metrics.comments = None;
        metrics.post_authors = None;
        metrics.comment_authors = None;
        metrics.participants = None;
    }
    if !bucket.coverage.registration {
        metrics.registrations = None;
    }
    metrics
}
pub(crate) fn changes(m: &Metrics, previous: &Metrics) -> BTreeMap<String, Change> {
    [
        ("posts", m.posts, previous.posts),
        ("miniapp_posts", m.miniapp_posts, previous.miniapp_posts),
        ("web_posts", m.web_posts, previous.web_posts),
        ("seed_posts", m.seed_posts, previous.seed_posts),
        ("unknown_posts", m.unknown_posts, previous.unknown_posts),
        ("comments", m.comments, previous.comments),
        ("participants", m.participants, previous.participants),
        ("post_authors", m.post_authors, previous.post_authors),
        (
            "comment_authors",
            m.comment_authors,
            previous.comment_authors,
        ),
        ("registrations", m.registrations, previous.registrations),
        ("active_users", m.active_users, previous.active_users),
        (
            "registered_participants",
            m.registered_participants,
            previous.registered_participants,
        ),
        (
            "new_participants",
            m.new_participants,
            previous.new_participants,
        ),
    ]
    .into_iter()
    .map(|(k, a, b)| (k.into(), change(a, b)))
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn zero_and_unavailable_changes_are_distinct() {
        assert_eq!(change(Some(2), Some(0)).state, "new");
        assert_eq!(change(Some(0), Some(0)).state, "unchanged");
        assert_eq!(change(Some(0), Some(2)).percent, Some(-100.));
        assert_eq!(change(None, Some(2)).state, "unavailable");
    }
}
