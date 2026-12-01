use super::*;
use crate::business::Error;
#[test]
fn report_dates_require_beijing_midnight_with_actionable_feedback() {
    let starts_at = DateTime::parse_from_rfc3339("2026-11-01T00:00:00+08:00")
        .unwrap()
        .with_timezone(&Utc);
    let ends_at = starts_at + chrono::Duration::days(1);
    assert!(
        ServiceCommand::Report(ReportInput {
            starts_at,
            ends_at,
            ..Default::default()
        })
        .validate()
        .is_ok()
    );
    for (start, end) in [
        (starts_at + chrono::Duration::hours(8), ends_at),
        (starts_at, ends_at + chrono::Duration::seconds(1)),
        (starts_at + chrono::Duration::nanoseconds(1), ends_at),
    ] {
        let error = ServiceCommand::Report(ReportInput {
            starts_at: start,
            ends_at: end,
            ..Default::default()
        })
        .validate()
        .unwrap_err();
        assert!(
            matches!(error, Error::Invalid(message) if message == "报告开始时间和结束时间都必须为北京时间当天 00:00")
        );
    }
}
#[test]
fn urls_are_not_arbitrary_scheme_executors() {
    for value in [
        "http://example.com",
        "https://127.0.0.1",
        "https://user:secret@example.com",
        "weixin://x",
        "https://a.local/x",
        "https://example.com/#x",
    ] {
        assert!(https_url(value).is_err(), "{value}");
    }
    assert!(https_url("https://service.example.com/help?channel=school").is_ok());
}
#[test]
fn shortcut_cannot_supply_raw_external_payloads() {
    assert!(
        serde_json::from_value::<ShortcutAction>(
            serde_json::json!({"kind":"web_view","url":"https://example.com"})
        )
        .is_err()
    );
    assert!(
        serde_json::from_value::<ChannelAction>(
            serde_json::json!({"kind":"copy_link","url":"https://example.com","secret":"x"})
        )
        .is_err()
    );
}
#[test]
fn members_cannot_use_future_preview_time() {
    let query = CatalogQuery {
        at: Some(Utc::now() + chrono::Duration::days(1)),
        ..Default::default()
    };
    assert!(ServiceCommand::Catalog(query).validate().is_err());
}
#[test]
fn category_overlay_distinguishes_inherit_clear_and_replace() {
    let inherit: Presentation = decode(&serde_json::json!({})).unwrap();
    let clear: Presentation = decode(&serde_json::json!({"category_id":null})).unwrap();
    let category = Uuid::new_v4();
    let replace: Presentation = decode(&serde_json::json!({"category_id":category})).unwrap();
    assert_eq!(inherit.category_id, None);
    assert_eq!(clear.category_id, Some(None));
    assert_eq!(replace.category_id, Some(Some(category)));
    assert_eq!(
        serde_json::to_value(clear).unwrap(),
        serde_json::json!({"category_id":null})
    );
}
#[test]
fn unified_metrics_reject_stale_events_and_missing_click_attempts() {
    let event = MetricInput {
        event_id: Uuid::new_v4(),
        resource_id: Uuid::new_v4(),
        event_type: "view".into(),
        display_cycle: Uuid::new_v4(),
        occurred_at: Utc::now() - chrono::Duration::days(8),
        channel: None,
        target_version_id: None,
        placement: "home_banner".into(),
        attempt_id: None,
    };
    assert!(ServiceCommand::Metric(event.clone()).validate().is_err());
    let click = MetricInput {
        event_type: "click".into(),
        occurred_at: Utc::now(),
        ..event
    };
    assert!(ServiceCommand::Metric(click).validate().is_err());
}
