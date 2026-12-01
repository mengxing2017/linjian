ALTER TABLE file_assets
    DROP CONSTRAINT file_assets_post_processing_check,
    ADD CONSTRAINT file_assets_image_processing_check
        CHECK (
            (purpose NOT IN ('post_image', 'feedback_evidence') AND processing_version IS NULL)
            OR (
                purpose = 'post_image'
                AND processing_version IS NOT NULL
                AND processing_version = 'post_jpeg_v1'
                AND mime_type = 'image/jpeg'
                AND size_bytes BETWEEN 1 AND 1048576
            )
            OR (
                purpose = 'feedback_evidence'
                AND (
                    processing_version IS NULL
                    OR (
                        processing_version = 'feedback_jpeg_v1'
                        AND mime_type = 'image/jpeg'
                        AND size_bytes BETWEEN 1 AND 1048576
                    )
                )
            )
        );
