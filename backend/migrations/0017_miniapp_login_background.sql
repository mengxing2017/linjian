ALTER TABLE site_settings
    ADD COLUMN miniapp_login_background_asset_id uuid REFERENCES operational_media(id);

CREATE OR REPLACE FUNCTION site_settings_logo_reference() RETURNS trigger
    LANGUAGE plpgsql AS $$
DECLARE old_assets uuid[] := '{}'; new_assets uuid[] := '{}'; object uuid; asset uuid;
BEGIN
 object := CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
 IF TG_OP IN ('UPDATE','DELETE') THEN
  old_assets := array_remove(ARRAY[OLD.logo_asset_id,OLD.miniapp_login_background_asset_id],NULL);
 END IF;
 IF TG_OP IN ('INSERT','UPDATE') THEN
  new_assets := array_remove(ARRAY[NEW.logo_asset_id,NEW.miniapp_login_background_asset_id],NULL);
 END IF;
 PERFORM id FROM file_assets WHERE id=ANY(old_assets || new_assets) ORDER BY id FOR UPDATE;
 FOREACH asset IN ARRAY new_assets LOOP
  PERFORM 1 FROM file_assets f JOIN operational_media m ON m.id=f.id
   WHERE f.id=asset AND f.purpose='operation_artwork' AND f.state='ready'
   AND f.school_id IS NULL AND m.school_id IS NULL;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Invalid site branding asset' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
  END IF;
  INSERT INTO file_asset_references(asset_id,object_type,object_id)
   VALUES(asset,'site_settings',object) ON CONFLICT DO NOTHING;
  UPDATE file_assets SET ever_bound=true,gc_after=NULL WHERE id=asset;
 END LOOP;
 DELETE FROM file_asset_references
  WHERE object_type='site_settings' AND object_id=object AND NOT (asset_id=ANY(new_assets));
 PERFORM linjian_refresh_file_gc(old_assets || new_assets);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
