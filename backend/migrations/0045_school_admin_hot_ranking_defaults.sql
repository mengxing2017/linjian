DO $$
DECLARE definitions jsonb;
BEGIN
    LOCK TABLE school_memberships, school_member_permission_overrides IN SHARE MODE;

    IF EXISTS (
        SELECT 1 FROM school_member_permission_overrides denied_read
        JOIN school_memberships member USING (school_id, account_id)
        WHERE member.role = 'admin'
          AND denied_read.permission_key = 'operation.hot-ranking.read'
          AND denied_read.effect = 'deny'
          AND NOT EXISTS (
              SELECT 1 FROM school_member_permission_overrides denied_manage
              WHERE denied_manage.school_id = denied_read.school_id
                AND denied_manage.account_id = denied_read.account_id
                AND denied_manage.permission_key = 'operation.hot-ranking.manage'
                AND denied_manage.effect = 'deny'
          )
    ) THEN
        RAISE EXCEPTION 'School hot ranking defaults require reviewing existing read denials'
            USING HINT = 'Use the existing member authorization workflow to review the affected school admins and deny management where viewing is denied before retrying migration 0045.';
    END IF;

    SELECT jsonb_agg(
        CASE WHEN definition->>'key' IN ('operation.hot-ranking.read', 'operation.hot-ranking.manage')
             THEN jsonb_set(definition, '{default_by_role,admin}', 'true'::jsonb, false)
             ELSE definition END ORDER BY position
    ) INTO definitions
    FROM jsonb_array_elements(forum_permission_catalog()) WITH ORDINALITY AS item(definition, position);

    EXECUTE format('CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', definitions::text));
END
$$;
