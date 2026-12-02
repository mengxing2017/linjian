-- Accept v2 uploads while preserving all assets allowed by the v1 policy.
-- Processing versions describe the stored bytes; do not relabel historical files.
ALTER TABLE file_assets DROP CONSTRAINT file_assets_image_processing_check;
ALTER TABLE file_assets ADD CONSTRAINT file_assets_image_processing_check CHECK (
    (purpose NOT IN ('post_image', 'feedback_evidence') AND processing_version IS NULL)
    OR (purpose = 'post_image' AND processing_version IS NOT NULL
        AND processing_version IN ('post_jpeg_v1', 'post_jpeg_v2')
        AND mime_type = 'image/jpeg' AND size_bytes BETWEEN 1 AND 1048576)
    OR (purpose = 'feedback_evidence' AND (
        processing_version IS NULL
        OR (processing_version IN ('feedback_jpeg_v1', 'feedback_jpeg_v2')
            AND mime_type = 'image/jpeg' AND size_bytes BETWEEN 1 AND 1048576)
    ))
);
