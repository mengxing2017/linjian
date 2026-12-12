INSERT INTO operation_daily_metrics SELECT * FROM pg_temp.service_cutover_daily;
INSERT INTO operation_report_snapshots SELECT * FROM pg_temp.service_cutover_reports;
INSERT INTO operation_metric_events SELECT * FROM pg_temp.service_cutover_events;
INSERT INTO operation_action_events SELECT * FROM pg_temp.service_cutover_actions;
