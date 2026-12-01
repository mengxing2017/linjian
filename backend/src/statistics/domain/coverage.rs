use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub struct Coverage {
    pub content_from: Option<DateTime<Utc>>,
    pub registration_from: Option<DateTime<Utc>>,
    pub activity_from: Option<DateTime<Utc>>,
    pub activity_through: Option<DateTime<Utc>>,
    pub content: bool,
    pub registration: bool,
    pub registration_assignment: bool,
    pub registration_base: bool,
    pub activity: bool,
    pub reasons: Vec<String>,
}

use super::Window;

#[derive(Clone)]
pub(crate) struct CoverageFacts {
    pub(crate) content: Option<DateTime<Utc>>,
    pub(crate) registration: Option<DateTime<Utc>>,
    pub(crate) unknown_time: bool,
    pub(crate) activity_start: Option<DateTime<Utc>>,
    pub(crate) activity_end: Option<DateTime<Utc>>,
    pub(crate) gaps: Vec<(DateTime<Utc>, DateTime<Utc>)>,
    pub(crate) content_gaps: Vec<(DateTime<Utc>, DateTime<Utc>)>,
    pub(crate) registration_gaps: Vec<(DateTime<Utc>, DateTime<Utc>)>,
}
impl CoverageFacts {
    pub(crate) fn at(&self, w: &Window, full: bool, unknown: bool, unknown_base: bool) -> Coverage {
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
        let activity = self.activity_start.is_some_and(|x| x <= w.start_at)
            && self.activity_end.is_some_and(|x| x >= w.actual_end_at)
            && !self
                .gaps
                .iter()
                .any(|(a, b)| *a < w.actual_end_at && *b > w.start_at);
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
        if !activity {
            reasons.push("访问数据尚不完整，可能尚未开始记录、更新延迟或部分记录缺失".into());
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
            activity,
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
            gaps: vec![],
            content_gaps: vec![],
            registration_gaps: vec![],
        }
    }

    #[test]
    fn assignment_gaps_only_mask_school_registration_coverage() {
        let window = window();
        let facts = facts(&window);
        let school = facts.at(&window, false, true, true);
        assert!(school.content && school.registration && school.activity);
        assert!(!school.registration_assignment && !school.registration_base);
        let platform = facts.at(&window, true, true, true);
        assert!(platform.registration_assignment && platform.registration_base);
    }

    #[test]
    fn gaps_use_half_open_time_windows() {
        let window = window();
        let mut facts = facts(&window);
        facts
            .content_gaps
            .push((window.actual_end_at, window.end_at));
        assert!(facts.at(&window, false, false, false).content);
        facts
            .content_gaps
            .push((window.start_at, window.actual_end_at));
        facts.gaps.push((window.start_at, window.actual_end_at));
        let coverage = facts.at(&window, false, false, false);
        assert!(!coverage.content && !coverage.activity);
        assert!(coverage.registration);
    }
}
