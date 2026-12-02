-- Run against the actual 0002 table before applying 0012, without business FKs.
INSERT INTO file_assets (
    id, school_id, owner_id, purpose, store_id, mime_type, size_bytes,
    width, height, sha256, state, idempotency_key, expires_at,
    upload_sha256, processing_version
)
SELECT gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), policy.purpose,
       gen_random_uuid(), policy.mime_type, policy.size_bytes,
       2, 2, repeat('a', 64), lifecycle.state, gen_random_uuid(), now(),
       repeat('b', 64), policy.processing_version
FROM (VALUES
    ('post_image', 'post_jpeg_v1', 'image/jpeg', 1048576),
    ('feedback_evidence', 'feedback_jpeg_v1', 'image/jpeg', 1048576),
    ('feedback_evidence', NULL, 'image/png', 5242880)
) AS policy(purpose, processing_version, mime_type, size_bytes)
CROSS JOIN (VALUES ('uploading'), ('ready'), ('pending_delete'), ('deleted')) AS lifecycle(state);

CREATE TEMP TABLE image_processing_before AS SELECT * FROM file_assets;
