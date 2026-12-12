CREATE TEMP TABLE service_cutover_daily ON COMMIT DROP AS TABLE operation_daily_metrics;
CREATE TEMP TABLE service_cutover_reports ON COMMIT DROP AS TABLE operation_report_snapshots;
CREATE TEMP TABLE service_cutover_events ON COMMIT DROP AS
    SELECT * FROM operation_metric_events WHERE target_version_id IS NULL;
CREATE TEMP TABLE service_cutover_actions ON COMMIT DROP AS
    SELECT a.* FROM operation_action_events a
    JOIN operation_metric_events e ON e.event_id = a.click_id WHERE e.target_version_id IS NULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM operation_service_targets)
        OR EXISTS (SELECT 1 FROM operation_cooperations)
        OR EXISTS (SELECT 1 FROM operation_partners) THEN
        CREATE TABLE legacy_service_v23_archive (
            source_table text NOT NULL,
            record_id uuid NOT NULL,
            payload jsonb NOT NULL,
            PRIMARY KEY (source_table, record_id)
        );
        REVOKE ALL ON legacy_service_v23_archive FROM PUBLIC;
        INSERT INTO legacy_service_v23_archive
            SELECT 'operation_service_targets', legacy.id, to_jsonb(legacy) FROM operation_service_targets legacy
            UNION ALL SELECT 'operation_target_versions', legacy.id, to_jsonb(legacy) FROM operation_target_versions legacy
            UNION ALL SELECT 'operation_target_reviews', legacy.id, to_jsonb(legacy) FROM operation_target_reviews legacy
            UNION ALL SELECT 'operation_partners', legacy.id, to_jsonb(legacy) FROM operation_partners legacy
            UNION ALL SELECT 'operation_cooperations', legacy.id, to_jsonb(legacy) FROM operation_cooperations legacy
            UNION ALL SELECT 'operation_resources', legacy.id, to_jsonb(legacy) FROM operation_resources legacy
                WHERE target_version_id IS NOT NULL OR cooperation_id IS NOT NULL
            UNION ALL SELECT 'operation_metric_events', legacy.event_id, to_jsonb(legacy) FROM operation_metric_events legacy
                WHERE target_version_id IS NOT NULL
            UNION ALL SELECT 'operation_action_events', legacy.event_id, to_jsonb(legacy) FROM operation_action_events legacy
                JOIN operation_metric_events event ON event.event_id = legacy.click_id WHERE event.target_version_id IS NOT NULL;

        UPDATE operation_resources
        SET active = false, revision = revision + 1, target_version_id = NULL, cooperation_id = NULL,
            action = CASE WHEN action->>'kind' = 'target_channel' THEN '{"kind":"none"}'::jsonb ELSE action END
        WHERE target_version_id IS NOT NULL OR cooperation_id IS NOT NULL;

        UPDATE file_asset_references r SET object_type = 'legacy_operation_target_versions'
        FROM operation_target_versions v WHERE r.object_type = 'operation_target_versions' AND r.object_id = v.id;
    END IF;
END $$;

TRUNCATE operation_action_events, operation_metric_events, operation_report_snapshots, operation_daily_metrics;
TRUNCATE operation_target_reviews;
DELETE FROM operation_target_versions;
DELETE FROM operation_service_targets;
DELETE FROM operation_cooperations;
DELETE FROM operation_partners;
