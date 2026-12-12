DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM operation_service_targets)
        OR EXISTS (SELECT 1 FROM operation_target_versions)
        OR EXISTS (SELECT 1 FROM operation_partners)
        OR EXISTS (SELECT 1 FROM operation_cooperations)
        OR EXISTS (SELECT 1 FROM operation_report_snapshots)
        OR EXISTS (SELECT 1 FROM operation_daily_metrics)
        OR EXISTS (SELECT 1 FROM operation_metric_events) THEN
        RAISE EXCEPTION 'service entry simplification requires empty legacy configuration and metrics';
    END IF;
END $$;

ALTER TABLE operation_resources
    DROP CONSTRAINT banner_target_boundary,
    DROP CONSTRAINT operation_action_boundary,
    DROP CONSTRAINT shortcut_target_reference,
    DROP COLUMN cooperation_id,
    DROP CONSTRAINT operation_resources_target_version_id_fkey,
    ADD COLUMN note text,
    ADD CONSTRAINT operation_action_boundary CHECK (coalesce(CASE kind
        WHEN 'banner' THEN action->>'kind' IN ('none','internal_page')
        WHEN 'qrcode' THEN action->>'kind' = 'none'
        WHEN 'shortcut' THEN action->>'kind' IN ('none','internal_page','external')
    END, false)),
    ADD CONSTRAINT operation_entry_version_boundary CHECK (
        target_version_id IS NULL OR (kind='shortcut' AND school_id IS NULL AND action->>'kind'='external')
    );

ALTER TABLE operation_target_versions DROP CONSTRAINT operation_target_versions_target_id_fkey;
ALTER TABLE operation_target_versions RENAME COLUMN target_id TO entry_id;
ALTER TABLE operation_target_versions RENAME TO operation_entry_versions;
ALTER TABLE operation_target_reviews RENAME TO operation_entry_reviews;
ALTER INDEX service_target_one_approved RENAME TO service_entry_one_approved;
ALTER TABLE operation_entry_versions
    ADD CONSTRAINT entry_version_owner FOREIGN KEY (entry_id) REFERENCES operation_resources(id),
    ADD CONSTRAINT entry_version_identity UNIQUE (entry_id,id);
ALTER TABLE operation_resources ADD CONSTRAINT entry_current_version FOREIGN KEY (id,target_version_id)
    REFERENCES operation_entry_versions(entry_id,id) DEFERRABLE INITIALLY DEFERRED;

DROP TABLE operation_service_targets;
DROP TABLE operation_cooperations;
DROP TABLE operation_partners;

CREATE OR REPLACE FUNCTION linjian_service_version_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.config IS DISTINCT FROM NEW.config OR OLD.entry_id<>NEW.entry_id OR OLD.creator_id<>NEW.creator_id
        OR OLD.version_number<>NEW.version_number OR OLD.content_digest<>NEW.content_digest OR OLD.created_at<>NEW.created_at THEN
        RAISE EXCEPTION 'Service version configurations are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION linjian_service_file_references() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE payload jsonb; previous uuid[]; assets uuid[]; asset uuid; object uuid; scope uuid;
BEGIN
    payload:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    object:=(payload->>'id')::uuid; scope:=(payload->>'school_id')::uuid;
    SELECT coalesce(array_agg(asset_id),'{}') INTO previous FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object;
    IF TG_OP='DELETE' THEN assets:='{}';
    ELSIF TG_TABLE_NAME='school_shortcut_overrides' THEN assets:=array_remove(ARRAY[(payload->'presentation'->'image_ref'->>'id')::uuid],NULL);
    ELSIF payload->'config'->'action'->>'kind'='qr_code' THEN assets:=ARRAY[(payload->'config'->'action'->>'asset_id')::uuid];
    ELSE assets:='{}';
    END IF;
    PERFORM id FROM file_assets WHERE id=ANY(previous || assets) ORDER BY id FOR UPDATE;
    DELETE FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object AND NOT(asset_id=ANY(assets));
    FOREACH asset IN ARRAY assets LOOP
        PERFORM 1 FROM file_assets WHERE id=asset AND purpose='operation_artwork' AND state='ready' AND school_id IS NOT DISTINCT FROM scope
            AND ((NOT ever_bound AND expires_at>now()) OR asset=ANY(previous) OR EXISTS(SELECT 1 FROM file_asset_references WHERE asset_id=asset));
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid service file binding' USING ERRCODE='23514', CONSTRAINT='file_asset_binding'; END IF;
        INSERT INTO file_asset_references VALUES(asset,TG_TABLE_NAME,object) ON CONFLICT DO NOTHING;
        UPDATE file_assets SET ever_bound=true,gc_after=NULL WHERE id=asset;
    END LOOP;
    PERFORM linjian_refresh_file_gc(previous || assets);
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;
