SELECT EXISTS (SELECT 1 FROM operation_service_targets)
    OR EXISTS (SELECT 1 FROM operation_target_versions)
    OR EXISTS (SELECT 1 FROM operation_partners)
    OR EXISTS (SELECT 1 FROM operation_cooperations)
    OR EXISTS (SELECT 1 FROM operation_report_snapshots)
    OR EXISTS (SELECT 1 FROM operation_daily_metrics)
    OR EXISTS (SELECT 1 FROM operation_metric_events);
