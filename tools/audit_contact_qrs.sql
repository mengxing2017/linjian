BEGIN READ ONLY;

WITH bindings AS (
    SELECT c.revision, c.enabled, entry.field, entry.asset_id
    FROM customer_config c
    CROSS JOIN LATERAL (VALUES
        ('service_asset_id', c.service_asset_id),
        ('join_asset_id', c.join_asset_id),
        ('business_asset_id', c.business_asset_id),
        ('fallback_asset_id', c.fallback_asset_id)
    ) AS entry(field, asset_id)
)
SELECT b.revision, b.enabled, b.field, b.asset_id,
       f.size_bytes, f.width, f.height, f.mime_type, f.state,
       CASE
           WHEN b.asset_id IS NULL THEN 'unconfigured'
           WHEN f.id IS NULL OR f.state <> 'ready' OR f.school_id IS NOT NULL THEN 'unavailable'
           WHEN f.size_bytes NOT BETWEEN 1 AND 524288
             OR f.width NOT BETWEEN 256 AND 1600
             OR f.height NOT BETWEEN 256 AND 1600
             OR f.mime_type NOT IN ('image/png', 'image/jpeg') THEN 'replace'
           WHEN q.source_hash = f.sha256 AND q.policy_version = 1 THEN 'validated'
           ELSE 'requires_static_validation'
       END AS status
FROM bindings b
LEFT JOIN file_assets f ON f.id = b.asset_id
LEFT JOIN contact_qr_validations q ON q.asset_id = f.id
ORDER BY b.field;

SELECT c.revision, entry.kind,
       CASE WHEN entry.asset_id IS NOT NULL THEN 'dedicated'
            WHEN c.fallback_asset_id IS NOT NULL THEN 'fallback'
            ELSE 'unavailable' END AS source,
       coalesce(entry.asset_id, c.fallback_asset_id) AS effective_asset_id
FROM customer_config c
CROSS JOIN LATERAL (VALUES
    ('service', c.service_asset_id), ('join', c.join_asset_id), ('business', c.business_asset_id)
) AS entry(kind, asset_id);

SELECT r.school_id, r.id AS resource_id, r.active, r.revision,
       f.id AS asset_id, f.size_bytes, f.width, f.height, f.mime_type, f.state
FROM operation_resources r
LEFT JOIN file_assets f ON f.id::text = r.image_ref->>'id'
WHERE r.kind = 'qrcode' AND r.deleted_at IS NULL
ORDER BY r.school_id NULLS FIRST, r.id;

SELECT v.target_id, v.id AS version_id, v.state, v.revision,
       channel->>'key' AS channel_key, f.id AS asset_id,
       f.size_bytes, f.width, f.height, f.mime_type, f.state AS asset_state
FROM operation_target_versions v
CROSS JOIN LATERAL jsonb_array_elements(v.config->'channels') AS channel
LEFT JOIN file_assets f ON f.id::text = channel->'action'->>'asset_id'
WHERE v.state IN ('approved', 'pending', 'draft') AND channel->'action'->>'kind' = 'qr_code'
ORDER BY v.target_id, v.id, channel_key;

ROLLBACK;
