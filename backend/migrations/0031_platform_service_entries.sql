ALTER TABLE operation_entry_versions
    DROP CONSTRAINT operation_target_versions_state_check,
    ADD CONSTRAINT operation_entry_versions_state_check CHECK (
        state IN ('draft', 'pending', 'approved', 'rejected', 'withdrawn', 'ready', 'superseded')
    );

DROP INDEX service_entry_one_approved;
CREATE UNIQUE INDEX service_entry_one_ready ON operation_entry_versions (entry_id) WHERE state = 'ready';

UPDATE operation_entry_versions AS version
SET state = 'ready'
FROM operation_resources AS entry
WHERE entry.id = version.entry_id AND entry.target_version_id = version.id
  AND entry.kind = 'shortcut' AND entry.action->>'kind' = 'external'
  AND version.state = 'approved'
  AND version.config = jsonb_build_object('action', jsonb_build_object(
      'kind', 'mini_program', 'short_link', version.config #>> '{action,short_link}'
  ))
  AND length(version.config #>> '{action,short_link}') <= 4096
  AND (version.config #>> '{action,short_link}') !~ '[[:cntrl:]]'
  AND (version.config #>> '{action,short_link}') ~ '^(mp://|#小程序://.*[^[:space:]].*/)[A-Za-z0-9_-]+$';

WITH disabled AS (
    UPDATE operation_resources AS entry
    SET active = false, revision = revision + 1
    WHERE entry.kind = 'shortcut' AND entry.action->>'kind' = 'external'
      AND entry.active AND entry.deleted_at IS NULL
      AND NOT EXISTS (
          SELECT 1 FROM operation_entry_versions AS version
          WHERE version.entry_id = entry.id AND version.id = entry.target_version_id AND version.state = 'ready'
      )
    RETURNING coalesce(school_id, '00000000-0000-0000-0000-000000000000'::uuid) AS scope
)
INSERT INTO operation_config_revisions (id, revision)
SELECT DISTINCT scope, 1 FROM disabled
ON CONFLICT (id) DO UPDATE SET revision = operation_config_revisions.revision + 1;

DO $$
DECLARE
    updated_catalog jsonb;
BEGIN
    SELECT jsonb_agg(definition ORDER BY position) INTO updated_catalog
    FROM jsonb_array_elements(forum_permission_catalog()) WITH ORDINALITY AS entry(definition, position)
    WHERE definition->>'key' NOT LIKE 'operation.shortcut.%';

    EXECUTE format(
        'CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', updated_catalog)
    );
END $$;

WITH removed AS (
    DELETE FROM school_member_permission_overrides WHERE permission_key LIKE 'operation.shortcut.%'
    RETURNING school_id, account_id
)
UPDATE school_member_authorizations AS member_auth
SET revision = revision + 1, updated_at = now()
FROM (SELECT DISTINCT school_id, account_id FROM removed) AS affected
WHERE member_auth.school_id = affected.school_id AND member_auth.account_id = affected.account_id;
