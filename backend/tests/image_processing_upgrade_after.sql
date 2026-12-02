DO $$
DECLARE
    sample file_assets%ROWTYPE;
    candidate file_assets%ROWTYPE;
    invalid jsonb;
BEGIN
    IF EXISTS (
        (SELECT * FROM file_assets EXCEPT SELECT * FROM image_processing_before)
        UNION ALL
        (SELECT * FROM image_processing_before EXCEPT SELECT * FROM file_assets)
    ) THEN
        RAISE EXCEPTION 'image processing migration changed historical metadata';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'file_assets'::regclass
          AND conname = 'file_assets_image_processing_check' AND convalidated
    ) THEN
        RAISE EXCEPTION 'image processing constraint must validate historical rows';
    END IF;

    -- Legacy rows remain writable by binding and garbage collection workflows.
    UPDATE file_assets SET ever_bound = true, gc_after = NULL WHERE state = 'ready';
    UPDATE file_assets SET state = 'pending_delete' WHERE state = 'uploading';
    UPDATE file_assets SET state = 'deleted' WHERE state = 'pending_delete';

    FOR sample IN SELECT * FROM image_processing_before WHERE processing_version IS NOT NULL LOOP
        candidate := sample;
        candidate.id := gen_random_uuid();
        candidate.idempotency_key := gen_random_uuid();
        candidate.processing_version := replace(sample.processing_version, '_v1', '_v2');
        INSERT INTO file_assets SELECT candidate.*;
        FOR invalid IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
            '{"processing_version":"unknown"}'::jsonb,
            jsonb_build_object('processing_version', CASE sample.purpose
                WHEN 'post_image' THEN 'feedback_jpeg_v2' ELSE 'post_jpeg_v2' END),
            '{"mime_type":"image/png"}'::jsonb,
            '{"size_bytes":1048577}'::jsonb,
            '{"size_bytes":0}'::jsonb
        )) LOOP
            BEGIN
                candidate := jsonb_populate_record(candidate, invalid);
                candidate.id := gen_random_uuid();
                candidate.idempotency_key := gen_random_uuid();
                INSERT INTO file_assets SELECT candidate.*;
                RAISE EXCEPTION 'invalid processed image accepted: %', invalid;
            EXCEPTION WHEN check_violation THEN NULL;
            END;
            candidate := sample;
            candidate.processing_version := replace(sample.processing_version, '_v1', '_v2');
        END LOOP;
    END LOOP;

    SELECT * INTO sample FROM image_processing_before WHERE purpose = 'post_image' LIMIT 1;
    sample.id := gen_random_uuid();
    sample.idempotency_key := gen_random_uuid();
    sample.processing_version := NULL;
    BEGIN
        INSERT INTO file_assets SELECT sample.*;
        RAISE EXCEPTION 'unversioned post image accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
END $$;
