ALTER TABLE file_assets
    ADD COLUMN upload_sha256 text NOT NULL,
    ADD COLUMN processing_version text,
    ADD CONSTRAINT file_assets_upload_sha256_check
        CHECK (upload_sha256 ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT file_assets_post_processing_check
        CHECK ((purpose <> 'post_image' AND processing_version IS NULL) OR (
            purpose = 'post_image'
            AND processing_version IS NOT NULL
            AND processing_version = 'post_jpeg_v1'
            AND mime_type = 'image/jpeg'
            AND size_bytes BETWEEN 1 AND 1048576
        ));
