-- Feedback tombstones retain evidence URLs without retaining active assets.
CREATE OR REPLACE FUNCTION linjian_file_references() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v jsonb; ids uuid[] := '{}'; previous uuid[]; asset uuid; object uuid; scope uuid; expected text;
BEGIN
 v := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 object := coalesce((v->>'id')::uuid,(v->>'account_id')::uuid,'00000000-0000-0000-0000-000000000001'::uuid);
 SELECT coalesce(array_agg(asset_id),'{}') INTO previous FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object;

 scope := (v->>'school_id')::uuid;
 IF TG_OP='DELETE' OR (TG_TABLE_NAME='posts' AND v->>'visibility'='deleted')
  OR (TG_TABLE_NAME='cases' AND v->>'kind'='feedback' AND v->>'deleted_at' IS NOT NULL) THEN
  ids := '{}';
 ELSIF TG_TABLE_NAME='posts' THEN
  expected := 'post_image'; ids := linjian_post_image_ids(object);
 ELSIF TG_TABLE_NAME='forum_publication_snapshots' THEN
  expected := 'post_image';
  SELECT coalesce(array_agg(asset_id),'{}') INTO ids FROM publication_snapshot_images WHERE snapshot_id=object;
 ELSIF TG_TABLE_NAME='cases' THEN
  expected := CASE WHEN TG_TABLE_NAME='cases' THEN 'feedback_evidence' ELSE 'post_image' END;
  SELECT coalesce(array_agg(DISTINCT split_part(x,'/',7)::uuid),'{}') INTO ids
   FROM jsonb_array_elements_text(coalesce(v->'images','[]')) x;
 ELSIF TG_TABLE_NAME='schools' THEN
  scope := object; expected := 'operation_artwork';
  ids := array_remove(ARRAY[(v->>'logo_asset_id')::uuid,(v->>'header_bg_asset_id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='miniapp_users' THEN
  expected := 'avatar'; ids := array_remove(ARRAY[(v->>'avatar_asset_id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='customer_config' THEN
  expected := 'operation_artwork';
  ids := array_remove(ARRAY[(v->>'business_asset_id')::uuid,(v->>'join_asset_id')::uuid,(v->>'service_asset_id')::uuid,(v->>'fallback_asset_id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='operation_resources' THEN
  expected := 'operation_artwork'; ids := array_remove(ARRAY[(v->'image_ref'->>'id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='operation_resource_publications' THEN
  expected := 'operation_artwork'; ids := array_remove(ARRAY[(v->'snapshot'->'image_ref'->>'id')::uuid],NULL);
 END IF;
 PERFORM id FROM file_assets WHERE id=ANY(previous || ids) ORDER BY id FOR UPDATE;
 DELETE FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object AND NOT(asset_id=ANY(ids));
 FOR asset IN SELECT DISTINCT unnest(ids) ORDER BY 1 LOOP
  PERFORM 1 FROM file_assets WHERE id=asset AND purpose=expected AND state='ready'
   AND school_id IS NOT DISTINCT FROM scope AND ((NOT ever_bound AND expires_at>now()) OR asset=ANY(previous)
    OR EXISTS(SELECT 1 FROM file_asset_references r WHERE r.asset_id=asset)
    OR EXISTS(SELECT 1 FROM file_asset_leases l WHERE l.asset_id=asset AND l.expires_at>now()));
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid file asset binding' USING ERRCODE='23514', CONSTRAINT='file_asset_binding'; END IF;
  INSERT INTO file_asset_references VALUES(asset,TG_TABLE_NAME,object) ON CONFLICT DO NOTHING;
  UPDATE file_assets SET ever_bound=true,gc_after=NULL WHERE id=asset;
 END LOOP;
 PERFORM linjian_refresh_file_gc(previous || ids);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

-- Keep tombstone evidence, but release its active protection. Other live and
-- historical references and leases remain authoritative for the shared asset.
DO $$
DECLARE assets uuid[];
BEGIN
 SELECT coalesce(array_agg(DISTINCT r.asset_id),'{}') INTO assets
 FROM file_asset_references r JOIN cases c ON c.id=r.object_id
 WHERE r.object_type='cases' AND c.kind='feedback' AND c.deleted_at IS NOT NULL;
 PERFORM id FROM file_assets WHERE id=ANY(assets) ORDER BY id FOR UPDATE;
 DELETE FROM file_asset_references r USING cases c
 WHERE r.object_type='cases' AND r.object_id=c.id
  AND c.kind='feedback' AND c.deleted_at IS NOT NULL;
 PERFORM linjian_refresh_file_gc(assets);
END $$;
