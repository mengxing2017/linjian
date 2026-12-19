use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub struct Coverage {
    pub content_from: Option<DateTime<Utc>>,
    pub registration_from: Option<DateTime<Utc>>,
    pub activity_from: Option<DateTime<Utc>>,
    pub activity_through: Option<DateTime<Utc>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity_until: Option<DateTime<Utc>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub activity_status: Option<ActivityStatus>,
    pub content: bool,
    pub registration: bool,
    pub registration_assignment: bool,
    pub registration_base: bool,
    pub activity: bool,
    pub reasons: Vec<String>,
}

use super::Window;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActivityStatus {
    Complete,
    Delayed,
    Unverified,
    BeforeCoverage,
    Gap,
    Future,
}

#[derive(Clone)]
pub(crate) struct CoverageFacts {
    pub(crate) content: Option<DateTime<Utc>>,
    pub(crate) registration: Option<DateTime<Utc>>,
    pub(crate) unknown_time: bool,
    pub(crate) activity_start: Option<DateTime<Utc>>,
    pub(crate) activity_end: Option<DateTime<Utc>>,
    pub(crate) live_through: Option<DateTime<Utc>>,
    pub(crate) gaps: Vec<(DateTime<Utc>, DateTime<Utc>)>,
    pub(crate) content_gaps: Vec<(DateTime<Utc>, DateTime<Utc>)>,
    pub(crate) registration_gaps: Vec<(DateTime<Utc>, DateTime<Utc>)>,
}
impl CoverageFacts {
    pub(crate) fn activity_at(&self, window: &Window) -> (ActivityStatus, Option<DateTime<Utc>>) {
        use ActivityStatus::*;
        if window.state == "future" || window.actual_end_at <= window.start_at {
            return (Future, None);
        }
        let Some(start) = self.activity_start else {
            return (Unverified, None);
        };
        if start > window.start_at {
            return (BeforeCoverage, None);
        }
        if self.gaps.iter().any(|(start, end)| {
            *start < *end && *start < window.actual_end_at && *end > window.start_at
        }) {
            return (Gap, None);
        }
        if self
            .activity_end
            .is_some_and(|end| end >= window.actual_end_at)
        {
            return (Complete, Some(window.actual_end_at));
        }
        if let Some(end) = self.live_through {
            let until =
                (window.actual_end_at < window.end_at && end > window.start_at).then_some(end);
            return (Delayed, until);
        }
        (Gap, None)
    }

    pub(crate) fn at(
        &self,
        w: &Window,
        full: bool,
        unknown: bool,
        unknown_base: bool,
        (activity_status, activity_until): (ActivityStatus, Option<DateTime<Utc>>),
    ) -> Coverage {
        let content = self.content.is_some_and(|x| x <= w.start_at)
            && !self
                .content_gaps
                .iter()
                .any(|(a, b)| *a < w.actual_end_at && *b > w.start_at);
        let registration = self.registration.is_some_and(|x| x <= w.start_at)
            && !self.unknown_time
            && !self
                .registration_gaps
                .iter()
                .any(|(a, b)| *a < w.actual_end_at && *b > w.start_at);
        let assignment = full || !unknown;
        let base_assignment = full || !unknown_base;
        let mut reasons = Vec::new();
        if !content {
            reasons.push("内容数据存在缺口".into());
        }
        if !registration {
            reasons.push("注册数据存在缺口或时间异常".into());
        }
        if !assignment || !base_assignment {
            reasons.push("注册学校归属数据缺失，学校注册统计不可用".into());
        }
        if let Some(reason) = match activity_status {
            ActivityStatus::Unverified => Some("活跃采集起点尚未确认"),
            ActivityStatus::BeforeCoverage => Some("所选周期早于活跃覆盖起点或超出保留范围"),
            ActivityStatus::Gap => Some("活跃数据存在采集缺口"),
            ActivityStatus::Delayed if activity_until.is_none() => Some("活跃数据仍在入库"),
            _ => None,
        } {
            reasons.push(reason.into());
        }
        Coverage {
            content,
            registration,
            registration_assignment: assignment,
            registration_base: !self.unknown_time
                && base_assignment
                && !self
                    .registration_gaps
                    .iter()
                    .any(|(start, _)| *start < w.actual_end_at),
            content_from: self.content,
            registration_from: self.registration,
            activity_from: self.activity_start,
            activity_through: self.activity_end,
            activity_until,
            activity_status: Some(activity_status),
            activity: activity_until.is_some(),
            reasons,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window() -> Window {
        let start = DateTime::parse_from_rfc3339("2026-11-30T16:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        Window {
            key: "day".into(),
            start_at: start,
            end_at: start + chrono::Duration::days(1),
            actual_end_at: start + chrono::Duration::hours(12),
            state: "partial".into(),
        }
    }

    fn facts(window: &Window) -> CoverageFacts {
        CoverageFacts {
            content: Some(window.start_at),
            registration: Some(window.start_at),
            unknown_time: false,
            activity_start: Some(window.start_at),
            activity_end: Some(window.actual_end_at),
            live_through: None,
            gaps: vec![],
            content_gaps: vec![],
            registration_gaps: vec![],
        }
    }

    #[test]
    fn assignment_gaps_only_mask_school_registration_coverage() {
        let window = window();
        let facts = facts(&window);
        let school = facts.at(&window, false, true, true, facts.activity_at(&window));
        assert!(school.content && school.registration && school.activity);
        assert!(!school.registration_assignment && !school.registration_base);
        let platform = facts.at(&window, true, true, true, facts.activity_at(&window));
        assert!(platform.registration_assignment && platform.registration_base);
    }

    #[test]
    fn gaps_use_half_open_time_windows() {
        let window = window();
        let mut facts = facts(&window);
        facts
            .content_gaps
            .push((window.actual_end_at, window.end_at));
        assert!(
            facts
                .at(&window, false, false, false, facts.activity_at(&window))
                .content
        );
        facts
            .content_gaps
            .push((window.start_at, window.actual_end_at));
        facts.gaps.push((window.start_at, window.actual_end_at));
        let coverage = facts.at(&window, false, false, false, facts.activity_at(&window));
        assert!(!coverage.content && !coverage.activity);
        assert!(coverage.registration);
    }

    #[test]
    fn live_watermark_allows_only_the_sealed_prefix_of_current_windows() {
        use ActivityStatus::*;
        let mut window = window();
        let mut facts = facts(&window);
        let cutoff = window.actual_end_at - chrono::Duration::seconds(2);
        facts.activity_end = Some(cutoff);
        facts.live_through = Some(cutoff);
        assert_eq!(facts.activity_at(&window), (Delayed, Some(cutoff)));
        let mut historical = window.clone();
        historical.end_at = historical.actual_end_at;
        assert_eq!(facts.activity_at(&historical), (Delayed, None));
        historical.end_at = cutoff;
        historical.actual_end_at = cutoff;
        assert_eq!(facts.activity_at(&historical), (Complete, Some(cutoff)));
        facts.gaps.push((cutoff, window.actual_end_at));
        assert_eq!(facts.activity_at(&window), (Gap, None));
        assert_eq!(facts.activity_at(&historical), (Complete, Some(cutoff)));
        facts.activity_start = Some(window.start_at + chrono::Duration::seconds(1));
        assert_eq!(facts.activity_at(&window), (BeforeCoverage, None));
        facts.activity_start = None;
        assert_eq!(facts.activity_at(&window), (Unverified, None));
        window.state = "future".into();
        assert_eq!(facts.activity_at(&window), (Future, None));
    }
}
