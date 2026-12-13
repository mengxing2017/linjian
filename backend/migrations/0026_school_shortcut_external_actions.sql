ALTER TABLE operation_resources
    DROP CONSTRAINT operation_entry_version_boundary,
    ADD CONSTRAINT operation_entry_version_boundary CHECK (
        target_version_id IS NULL OR (kind = 'shortcut' AND action->>'kind' = 'external')
    );
