INSERT INTO accounts (id, username, display_name, platform_admin)
VALUES ('10000000-0000-0000-0000-000000000007', 'cutover-root', '迁移管理员', true);
INSERT INTO schools (id, name, latitude, longitude, province, city, area)
VALUES ('10000000-0000-0000-0000-000000000008', '迁移测试学校', 23.1, 113.3, '广东省', '广州市', '天河区');
INSERT INTO operation_partners VALUES ('10000000-0000-0000-0000-000000000001', 'partner', 'contact', true, 1);
INSERT INTO operation_cooperations (id, partner_id, name, model, disclosure, channel_code, active)
VALUES ('10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001', 'project', 'sponsor', 'disclosure', 'channel', true);
INSERT INTO operation_service_targets (id) VALUES ('10000000-0000-0000-0000-000000000003');
INSERT INTO operation_target_versions (id, target_id, version_number, content_digest, config, state, creator_id)
SELECT '10000000-0000-0000-0000-000000000004', '10000000-0000-0000-0000-000000000003', 1, 'test', '{"channels":[]}', 'approved', id FROM accounts WHERE platform_admin;
INSERT INTO operation_target_reviews (id, version_id, actor_id, decision, reason)
SELECT gen_random_uuid(), '10000000-0000-0000-0000-000000000004', id, 'approve', 'legacy review' FROM accounts WHERE platform_admin;
INSERT INTO operation_resources (id, kind, title) VALUES ('10000000-0000-0000-0000-000000000005', 'banner', 'banner');
INSERT INTO operation_resources (id, kind, title, action, cooperation_id, target_version_id)
VALUES ('10000000-0000-0000-0000-000000000006', 'shortcut', 'legacy link',
    '{"kind":"target_channel","version_id":"10000000-0000-0000-0000-000000000004"}',
    '10000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000004');
INSERT INTO operation_metric_events (event_id, resource_id, school_id, account_id, event_type, display_cycle, occurred_at, target_version_id, placement, attempt_id)
SELECT gen_random_uuid(), r.id, s.id, a.id, 'click', gen_random_uuid(), now(), r.target_version_id,
    CASE r.kind WHEN 'banner' THEN 'home_banner' ELSE 'home_shortcut' END, gen_random_uuid()
FROM operation_resources r CROSS JOIN schools s CROSS JOIN accounts a WHERE a.platform_admin;
INSERT INTO operation_action_events (event_id, click_id, stage, attempt_id, outcome, occurred_at)
SELECT gen_random_uuid(), event_id, 'navigation_api', attempt_id, 'api_success', occurred_at FROM operation_metric_events;
INSERT INTO operation_daily_metrics (school_id, day, resource_id, channel, target_version, dimension_key, dimensions, views)
SELECT s.id, current_date, r.id, '', coalesce(r.target_version_id::text,''), 'test', '{}', CASE r.kind WHEN 'banner' THEN 2 ELSE 7 END
FROM schools s CROSS JOIN operation_resources r;
INSERT INTO operation_report_snapshots (id, actor_id, report)
SELECT gen_random_uuid(), id, '{"rows":[]}' FROM accounts WHERE platform_admin;
