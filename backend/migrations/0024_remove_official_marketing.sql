DROP TABLE marketing_events, school_marketing_settings, marketing_slots;

DELETE FROM school_member_permission_overrides
WHERE permission_key IN ('operation.marketing.read', 'operation.marketing.update');

DO $$
DECLARE catalog jsonb;
BEGIN
    SELECT jsonb_agg(permission ORDER BY position) INTO catalog
    FROM jsonb_array_elements(forum_permission_catalog()) WITH ORDINALITY AS item(permission, position)
    WHERE permission->>'key' NOT IN ('operation.marketing.read', 'operation.marketing.update');
    EXECUTE format('CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', catalog::text));
END $$;
