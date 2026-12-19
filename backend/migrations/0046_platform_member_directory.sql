DO $$
DECLARE
    updated_catalog jsonb;
BEGIN
    SELECT jsonb_agg(definition ORDER BY position) INTO updated_catalog
    FROM jsonb_array_elements(forum_permission_catalog()) WITH ORDINALITY AS entry(definition, position)
    WHERE definition->>'key' NOT IN ('school.member.read', 'school.member.recommendation.assign');

    EXECUTE format(
        'CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', updated_catalog)
    );
END $$;

WITH removed AS (
    DELETE FROM school_member_permission_overrides
    WHERE permission_key IN ('school.member.read', 'school.member.recommendation.assign')
    RETURNING school_id, account_id
)
UPDATE school_member_authorizations AS auth
SET revision = revision + 1, updated_at = now()
FROM (SELECT DISTINCT school_id, account_id FROM removed) AS affected
WHERE auth.school_id = affected.school_id AND auth.account_id = affected.account_id;
