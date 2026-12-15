WITH removed AS (
    DELETE FROM operation_home_entry_items
    WHERE item->'action'->>'kind' = 'mini_program'
      AND (item->'action') ? 'version_id'
    RETURNING school_id
)
UPDATE operation_home_entry_configs
SET revision = revision + 1, updated_at = now()
WHERE school_id IN (SELECT school_id FROM removed);
