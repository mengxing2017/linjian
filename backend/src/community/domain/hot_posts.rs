use crate::business::{Error, Result, require, text};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Copy)]
pub struct HotPostPolicy {
    pub window: Duration,
    pub comment_weight: i64,
    pub offset_hours: f64,
    pub exponent: f64,
    pub minimum_engagement: i64,
}

impl Default for HotPostPolicy {
    fn default() -> Self {
        Self {
            window: Duration::days(7),
            comment_weight: 2,
            offset_hours: 2.0,
            exponent: 0.6,
            minimum_engagement: 3,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct HotPostsQuery {
    pub limit: u8,
}

impl Default for HotPostsQuery {
    fn default() -> Self {
        Self { limit: 10 }
    }
}

impl HotPostsQuery {
    pub fn validate(&self) -> Result<()> {
        require((1..=20).contains(&self.limit), "热榜条数必须为 1–20")
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub struct HotPostSummary {
    pub id: Uuid,
    pub school_id: Uuid,
    pub rank: i64,
    pub display_label: String,
    pub like_count: i64,
    pub comment_count: i64,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct HotPostsMeta {
    pub window_start: DateTime<Utc>,
    pub window_end: DateTime<Utc>,
    pub ranked_at: DateTime<Utc>,
    pub validated_at: DateTime<Utc>,
    pub limit: u8,
    #[serde(flatten, skip_serializing_if = "Option::is_none")]
    pub display: Option<DisplayMeta>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct DisplayMeta {
    pub period: Option<Period>,
    pub default_period: Option<Period>,
    pub enabled_periods: Vec<Period>,
    pub effective_limit: u8,
}

#[derive(Debug)]
pub struct HotPostsResult {
    pub items: Vec<HotPostSummary>,
    pub meta: HotPostsMeta,
}

#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Period {
    Week,
    Month,
}

impl Period {
    pub fn key(self) -> &'static str {
        match self {
            Self::Week => "week",
            Self::Month => "month",
        }
    }

    pub fn window(self) -> Duration {
        Duration::days(match self {
            Self::Week => 7,
            Self::Month => 30,
        })
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PeriodRequest {
    Default,
    Week,
    Month,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    pub week_enabled: bool,
    pub month_enabled: bool,
    pub week_limit: u8,
    pub month_limit: u8,
    pub default_period: Option<Period>,
    pub revision: i64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            week_enabled: true,
            month_enabled: false,
            week_limit: 10,
            month_limit: 10,
            default_period: Some(Period::Week),
            revision: 0,
        }
    }
}

impl Settings {
    pub fn enabled(&self, period: Period) -> bool {
        match period {
            Period::Week => self.week_enabled,
            Period::Month => self.month_enabled,
        }
    }

    pub fn limit(&self, period: Period) -> u8 {
        match period {
            Period::Week => self.week_limit,
            Period::Month => self.month_limit,
        }
    }

    pub fn capacity(&self, period: Period) -> usize {
        usize::from(self.limit(period).saturating_sub(1).min(2))
    }

    pub fn normalize(&mut self) -> Result<()> {
        for limit in [self.week_limit, self.month_limit] {
            HotPostsQuery { limit }.validate()?;
        }
        self.default_period = match (self.week_enabled, self.month_enabled) {
            (true, true) => Some(
                self.default_period
                    .ok_or_else(|| Error::Invalid("请选择首页默认榜单".into()))?,
            ),
            (true, false) => Some(Period::Week),
            (false, true) => Some(Period::Month),
            (false, false) => None,
        };
        Ok(())
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecommendationInput {
    pub period: Period,
    pub post_id: Uuid,
    pub starts_at: Option<DateTime<Utc>>,
    pub ends_at: DateTime<Utc>,
    pub priority: i32,
    pub reason: String,
    pub revision: Option<i64>,
}

#[derive(Clone, Debug, sqlx::FromRow, Serialize)]
pub struct Recommendation {
    pub id: Uuid,
    pub school_id: Uuid,
    pub period: String,
    pub post_id: Uuid,
    pub starts_at: DateTime<Utc>,
    pub ends_at: DateTime<Utc>,
    pub priority: i32,
    pub reason: String,
    pub revision: i64,
    pub terminated_at: Option<DateTime<Utc>>,
    pub termination: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preview {
    pub period: Period,
    pub at: Option<DateTime<Utc>>,
    pub settings: Option<Settings>,
    pub recommendation: Option<RecommendationInput>,
    pub recommendation_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RecommendationQuery {
    pub period: Period,
    pub status: Option<String>,
    pub page: Option<u32>,
}

pub enum AdminCommand {
    Settings,
    SaveSettings(Settings),
    List(RecommendationQuery),
    Save(Option<Uuid>, RecommendationInput),
    Withdraw(Uuid, i64),
    Preview(Preview, bool),
    Candidates(String),
}

impl AdminCommand {
    pub fn requires_manage(&self) -> bool {
        matches!(
            self,
            Self::SaveSettings(_) | Self::Save(..) | Self::Withdraw(..) | Self::Preview(_, true)
        )
    }
}

impl RecommendationInput {
    pub fn build(self, school: Uuid, id: Uuid, now: DateTime<Utc>) -> Result<Recommendation> {
        let starts_at = self.starts_at.unwrap_or(now);
        require(
            self.ends_at > now
                && self.ends_at > starts_at
                && self.ends_at - starts_at <= self.period.window(),
            "推荐结束时间须晚于当前及开始时间，且时长不能超过一个榜单周期",
        )?;
        require((1..=9999).contains(&self.priority), "推荐顺序必须为 1–9999")?;
        Ok(Recommendation {
            id,
            school_id: school,
            period: self.period.key().into(),
            post_id: self.post_id,
            starts_at,
            ends_at: self.ends_at,
            priority: self.priority,
            reason: text(&self.reason, 1, 500)?,
            revision: self.revision.unwrap_or(0),
            terminated_at: None,
            termination: None,
        })
    }
}

pub fn schedule_conflicts(
    items: &[Recommendation],
    capacity: usize,
    now: DateTime<Utc>,
) -> Vec<Uuid> {
    let mut boundaries = Vec::with_capacity(items.len() * 2);
    for item in items
        .iter()
        .filter(|item| item.termination.is_none() && item.ends_at > now)
    {
        boundaries.push((item.starts_at.max(now), true, item.id, item.post_id));
        boundaries.push((item.ends_at, false, item.id, item.post_id));
    }
    boundaries.sort_unstable();
    let mut active = std::collections::BTreeMap::new();
    let mut conflicts = std::collections::BTreeSet::new();
    for (_, starts, id, post_id) in boundaries {
        if starts {
            for (&other, _) in active.iter().filter(|(_, post)| **post == post_id) {
                conflicts.extend([id, other]);
            }
            active.insert(id, post_id);
            if active.len() > capacity {
                conflicts.extend(active.keys().copied());
            }
        } else {
            active.remove(&id);
        }
    }
    conflicts.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hot_posts_policy_and_limits_are_explicit() {
        let policy = HotPostPolicy::default();
        assert_eq!(policy.window, Duration::days(7));
        assert_eq!(policy.comment_weight, 2);
        assert_eq!(policy.minimum_engagement, 3);
        assert_eq!(policy.offset_hours, 2.0);
        assert_eq!(policy.exponent, 0.6);
        assert_eq!(HotPostsQuery::default().limit, 10);
        for limit in [1, 10, 20] {
            assert!(HotPostsQuery { limit }.validate().is_ok());
        }
        for limit in [0, 21, 255] {
            assert!(HotPostsQuery { limit }.validate().is_err());
        }
        assert!(serde_json::from_str::<HotPostsQuery>(r#"{"limit":10,"sort":"browse"}"#).is_err());
    }
}
