ALTER TABLE operation_resources
    DROP CONSTRAINT operation_resources_kind_check,
    DROP CONSTRAINT operation_resources_popup_strategy_check,
    DROP CONSTRAINT operation_action_boundary,
    ADD COLUMN popup_style text,
    ADD COLUMN popup_priority integer NOT NULL DEFAULT 0,
    ADD COLUMN popup_alt text NOT NULL DEFAULT '',
    ADD COLUMN popup_action_label text NOT NULL DEFAULT '',
    ADD COLUMN popup_publication bigint,
    ADD COLUMN popup_reminder bigint NOT NULL DEFAULT 1,
    ADD COLUMN popup_needs_repair boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT operation_resources_kind_check CHECK (kind IN ('banner','qrcode','shortcut','home_popup')),
    ADD CONSTRAINT operation_action_boundary CHECK (coalesce(CASE kind
        WHEN 'banner' THEN action->>'kind' IN ('none','internal_page')
        WHEN 'qrcode' THEN action->>'kind' = 'none'
        WHEN 'shortcut' THEN action->>'kind' IN ('none','internal_page','external')
        WHEN 'home_popup' THEN action->>'kind' IN ('none','internal_page')
    END, false)),
    ADD CONSTRAINT operation_resources_popup_strategy_check CHECK (
        popup_strategy IN ('always','daily','interval') OR (kind='home_popup' AND popup_strategy IN ('once','manual'))
    ),
    ADD CONSTRAINT operation_home_popup_shape CHECK (
        kind <> 'home_popup' OR (
            popup_style IS NOT NULL AND popup_style IN ('text','poster','qrcode')
            AND action->>'kind' IN ('none','internal_page')
            AND popup_reminder > 0 AND (popup_publication IS NULL OR popup_publication > 0)
            AND (popup_publication IS NOT NULL OR NOT active)
        )
    );

ALTER TABLE operation_resources DISABLE TRIGGER file_references;
UPDATE operation_resources AS resource SET
    kind='home_popup', popup_style='qrcode', popup_publication=1,
    popup_needs_repair=(char_length(btrim(resource.title)) NOT BETWEEN 1 AND 100
        OR char_length(resource.content)>255 OR NOT EXISTS (
            SELECT 1 FROM operational_media AS media JOIN file_assets AS asset ON asset.id=media.id
            WHERE media.id::text=resource.image_ref->>'id'
            AND media.school_id IS NOT DISTINCT FROM resource.school_id AND asset.state='ready'
        ))
WHERE resource.kind='qrcode';
DROP TRIGGER file_references ON operation_resources;
CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE OF image_ref, school_id ON operation_resources
    FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TABLE operation_home_popup_drafts (
    resource_id uuid PRIMARY KEY REFERENCES operation_resources(id),
    image_asset_id uuid,
    configuration jsonb NOT NULL
);

CREATE FUNCTION linjian_home_popup_draft_files() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous uuid; current_asset uuid; object uuid; scope uuid;
BEGIN
    object := CASE WHEN TG_OP='DELETE' THEN OLD.resource_id ELSE NEW.resource_id END;
    previous := CASE WHEN TG_OP<>'INSERT' THEN OLD.image_asset_id END;
    current_asset := CASE WHEN TG_OP<>'DELETE' THEN NEW.image_asset_id END;
    SELECT school_id INTO scope FROM operation_resources WHERE id=object;
    PERFORM id FROM file_assets WHERE id IN (previous,current_asset) ORDER BY id FOR UPDATE;
    IF previous IS DISTINCT FROM current_asset AND previous IS NOT NULL THEN
        DELETE FROM file_asset_references WHERE asset_id=previous AND object_type=TG_TABLE_NAME AND object_id=object;
    END IF;
    IF current_asset IS NOT NULL THEN
        PERFORM 1 FROM file_assets WHERE id=current_asset AND purpose='operation_artwork' AND state='ready'
            AND school_id IS NOT DISTINCT FROM scope AND ((NOT ever_bound AND expires_at>now()) OR previous=current_asset
            OR EXISTS(SELECT 1 FROM file_asset_references WHERE asset_id=current_asset)
            OR EXISTS(SELECT 1 FROM file_asset_leases WHERE asset_id=current_asset AND expires_at>now()));
        IF NOT FOUND THEN RAISE EXCEPTION 'Invalid file asset binding' USING ERRCODE='23514', CONSTRAINT='file_asset_binding'; END IF;
        INSERT INTO file_asset_references VALUES(current_asset,TG_TABLE_NAME,object) ON CONFLICT DO NOTHING;
        UPDATE file_assets SET ever_bound=true,gc_after=NULL WHERE id=current_asset;
    END IF;
    PERFORM linjian_refresh_file_gc(array_remove(ARRAY[previous,current_asset],NULL));
    RETURN NULL;
END $$;
CREATE TRIGGER file_references AFTER INSERT OR UPDATE OR DELETE ON operation_home_popup_drafts
    FOR EACH ROW EXECUTE FUNCTION linjian_home_popup_draft_files();

CREATE TABLE operation_home_popup_events (
    event_id uuid PRIMARY KEY,
    resource_id uuid NOT NULL REFERENCES operation_resources(id),
    publication bigint NOT NULL CHECK (publication > 0),
    school_id uuid NOT NULL REFERENCES schools(id),
    attempt_id uuid NOT NULL,
    entry text NOT NULL CHECK (entry IN ('auto','announcement','school_group')),
    event_type text NOT NULL CHECK (event_type IN ('view','action_click','close','asset_failure')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX operation_home_popup_event_report ON operation_home_popup_events(resource_id, school_id, publication, entry, event_type);

DO $migration$
DECLARE definitions jsonb;
BEGIN
    SELECT forum_permission_catalog() || jsonb_agg(jsonb_build_object(
        'id', item.id, 'key', 'operation.popup.'||item.verb, 'name', item.title,
        'description', item.title||'（本校）', 'group', '运营展示',
        'applicable_roles', jsonb_build_array('admin','operator'),
        'default_by_role', jsonb_build_object('admin',false,'operator',false),
        'requires', CASE WHEN item.verb='read' THEN '[]'::jsonb ELSE '["operation.popup.read"]'::jsonb END,
        'high_risk', false) ORDER BY item.id)
    INTO definitions FROM (VALUES ('P62','read','查看首页运营弹窗'), ('P63','create','新增首页运营弹窗'),
        ('P64','update','编辑首页运营弹窗'), ('P65','delete','删除首页运营弹窗')) AS item(id,verb,title);
    EXECUTE format('CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', definitions::text));
END
$migration$;
