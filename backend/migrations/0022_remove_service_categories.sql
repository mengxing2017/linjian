DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM operation_service_categories)
        OR EXISTS (SELECT 1 FROM school_shortcut_overrides WHERE presentation ? 'category_id') THEN
        RAISE EXCEPTION 'cannot remove service categories while category data exists';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION linjian_shortcut_override_links() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM operation_resources WHERE id=NEW.resource_id AND kind='shortcut'
        AND school_id IS NULL AND deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'override requires a live platform shortcut' USING ERRCODE='23503',CONSTRAINT='shortcut_override_live_resource';
    END IF;
    RETURN NEW;
END $$;

ALTER TABLE operation_resources DROP COLUMN category_id;
DROP TABLE operation_service_categories;
DROP FUNCTION linjian_category_override_delete_guard();

DELETE FROM school_member_permission_overrides WHERE permission_key LIKE 'operation.category.%';

DO $$
DECLARE catalog jsonb;
BEGIN
    SELECT jsonb_agg(permission ORDER BY position) INTO catalog
    FROM jsonb_array_elements(forum_permission_catalog()) WITH ORDINALITY AS item(permission, position)
    WHERE permission->>'key' NOT LIKE 'operation.category.%';
    EXECUTE format('CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', catalog::text));
END $$;
