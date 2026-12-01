ALTER TABLE posts ADD COLUMN image_digest text NOT NULL DEFAULT '';
ALTER TABLE file_assets ADD CONSTRAINT file_assets_school_purpose_key UNIQUE (school_id,id,purpose);

CREATE TABLE post_images (
 school_id uuid NOT NULL,
 post_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 position smallint NOT NULL CHECK (position BETWEEN 0 AND 8),
 purpose text NOT NULL DEFAULT 'post_image' CHECK (purpose='post_image'),
 PRIMARY KEY (school_id,post_id,position),
 UNIQUE (school_id,post_id,asset_id),
 FOREIGN KEY (school_id,post_id) REFERENCES posts(school_id,id) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY (school_id,asset_id,purpose) REFERENCES file_assets(school_id,id,purpose) DEFERRABLE
);
CREATE INDEX post_images_asset ON post_images(asset_id,post_id);
CREATE INDEX post_images_post ON post_images(post_id,position) INCLUDE(asset_id,school_id);
CREATE INDEX file_asset_references_object ON file_asset_references(object_type,object_id,asset_id);

CREATE TABLE publication_snapshot_images (
 school_id uuid NOT NULL,
 post_id uuid NOT NULL,
 snapshot_id uuid NOT NULL,
 asset_id uuid NOT NULL,
 position smallint NOT NULL CHECK (position BETWEEN 0 AND 8),
 purpose text NOT NULL DEFAULT 'post_image' CHECK (purpose='post_image'),
 PRIMARY KEY (snapshot_id,position),
 UNIQUE (snapshot_id,asset_id),
 FOREIGN KEY (school_id,post_id,snapshot_id) REFERENCES forum_publication_snapshots(school_id,post_id,id) DEFERRABLE,
 FOREIGN KEY (school_id,asset_id,purpose) REFERENCES file_assets(school_id,id,purpose) DEFERRABLE
);
CREATE INDEX publication_snapshot_images_asset ON publication_snapshot_images(asset_id,snapshot_id);

CREATE FUNCTION linjian_post_image_ids(object uuid) RETURNS uuid[] LANGUAGE sql STABLE AS $$
 SELECT coalesce(array_agg(asset_id ORDER BY position),'{}') FROM post_images WHERE post_id=object
$$;
CREATE FUNCTION linjian_post_image_key(object uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT array_to_string(linjian_post_image_ids(object),',')
$$;
CREATE FUNCTION linjian_post_image_urls(object uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(jsonb_agg('/api/v1/schools/'||school_id||'/media/'||asset_id ORDER BY position),'[]')
 FROM post_images WHERE post_id=object
$$;
CREATE FUNCTION linjian_post_image_items(object uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('asset_id',f.id,'position',i.position,
  'url','/api/v1/schools/'||i.school_id||'/media/'||f.id,
  'thumbnail_url','/api/v1/schools/'||i.school_id||'/media/'||f.id||'?variant=feed',
  'width',f.width,'height',f.height,'mime_type',f.mime_type,'size_bytes',f.size_bytes) ORDER BY i.position),'[]')
 FROM post_images i JOIN file_assets f ON f.id=i.asset_id WHERE i.post_id=object
$$;
CREATE FUNCTION linjian_post_document(item posts) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT (to_jsonb(item)-'image_digest')||jsonb_build_object(
  'images',linjian_post_image_urls(item.id),'image_asset_ids',linjian_post_image_ids(item.id),
  'image_items',linjian_post_image_items(item.id))
$$;

CREATE FUNCTION linjian_post_images_consistent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE object uuid; expected text; total integer; last_position integer;
BEGIN
 FOR object IN SELECT DISTINCT (entry->>(CASE WHEN TG_TABLE_NAME='posts' THEN 'id' ELSE 'post_id' END))::uuid
  FROM (VALUES(to_jsonb(NEW)),(to_jsonb(OLD))) versions(entry) WHERE entry IS NOT NULL LOOP
  SELECT image_digest INTO expected FROM posts WHERE id=object;
  IF NOT FOUND THEN CONTINUE; END IF;
  SELECT count(*),max(position) INTO total,last_position FROM post_images WHERE post_id=object;
  IF expected IS DISTINCT FROM linjian_post_image_key(object) OR (total>0 AND last_position<>total-1) THEN
   RAISE EXCEPTION 'Invalid ordered post images' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
  END IF;
 END LOOP;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER post_images_consistent AFTER INSERT OR UPDATE OR DELETE ON post_images
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_post_images_consistent();
CREATE CONSTRAINT TRIGGER post_image_digest_consistent AFTER INSERT OR UPDATE ON posts
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_post_images_consistent();

CREATE FUNCTION linjian_snapshot_images() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO publication_snapshot_images(school_id,post_id,snapshot_id,asset_id,position)
 SELECT school_id,post_id,NEW.id,asset_id,position FROM post_images WHERE post_id=NEW.post_id;
 RETURN NEW;
END $$;
CREATE TRIGGER aaa_snapshot_images AFTER INSERT ON forum_publication_snapshots
 FOR EACH ROW EXECUTE FUNCTION linjian_snapshot_images();
CREATE FUNCTION linjian_snapshot_images_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' OR NOT EXISTS(SELECT 1 FROM forum_publication_snapshots s
  JOIN post_images i ON i.post_id=s.post_id AND i.school_id=s.school_id
  WHERE s.id=NEW.snapshot_id AND s.school_id=NEW.school_id AND s.post_id=NEW.post_id
   AND i.asset_id=NEW.asset_id AND i.position=NEW.position
   AND s.images->>NEW.position = '/api/v1/schools/'||NEW.school_id||'/media/'||NEW.asset_id) THEN
  RAISE EXCEPTION 'Publication images are immutable';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER snapshot_images_immutable BEFORE INSERT OR UPDATE OR DELETE ON publication_snapshot_images
 FOR EACH ROW EXECUTE FUNCTION linjian_snapshot_images_immutable();

CREATE OR REPLACE FUNCTION forum_guard_new_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM posts p JOIN moderation_events m ON m.id=NEW.moderation_event_id JOIN schools s ON s.id=p.school_id AND s.active
  WHERE p.id=NEW.post_id AND p.school_id=NEW.school_id AND p.author_id=NEW.author_id
   AND p.content_revision=NEW.content_revision AND p.revision+1=NEW.approved_post_revision
   AND p.title=NEW.title AND p.content=NEW.content AND linjian_post_image_urls(p.id)=NEW.images AND p.tags=NEW.tags
   AND m.school_id=p.school_id AND m.object_id=p.id AND m.object_kind='post' AND m.decision='approved'
   AND m.content_revision=p.content_revision AND m.decision_source=NEW.decision_source
   AND ((NEW.decision_source='human' AND m.actor_id=NEW.moderator_id AND m.review_digest IS NOT NULL)
    OR (NEW.decision_source='automatic' AND m.actor_id IS NULL AND NEW.moderator_id IS NULL
     AND m.policy_revision=NEW.policy_revision AND s.revision=NEW.policy_revision AND s.config->>'post_audit_mode'='auto'))
 ) THEN RAISE EXCEPTION 'snapshot requires matching current decision and content'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION forum_guard_post_publication() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.created_via,NEW.source_projection) IS DISTINCT FROM (OLD.created_via,OLD.source_projection) THEN RAISE EXCEPTION 'post provenance is immutable'; END IF;
  IF (NEW.title,NEW.content,NEW.image_digest,NEW.tags) IS DISTINCT FROM (OLD.title,OLD.content,OLD.image_digest,OLD.tags) THEN
   NEW.content_revision:=OLD.content_revision+1;
   NEW.approved_snapshot_id:=NULL;
   NEW.audit_status:='pending';
  ELSE NEW.content_revision:=OLD.content_revision; END IF;
 END IF;
 IF NEW.audit_status<>'approved' THEN NEW.approved_snapshot_id:=NULL; END IF;
 IF NEW.audit_status='approved' AND NOT EXISTS(
  SELECT 1 FROM forum_publication_snapshots p JOIN moderation_events m ON m.id=p.moderation_event_id
  WHERE p.id=NEW.approved_snapshot_id AND p.school_id=NEW.school_id AND p.post_id=NEW.id
   AND p.content_revision=NEW.content_revision AND p.title=NEW.title AND p.content=NEW.content AND p.images=linjian_post_image_urls(NEW.id) AND p.tags=NEW.tags
   AND p.approved_post_revision<=NEW.revision
   AND (p.approved_post_revision=NEW.revision OR (TG_OP='UPDATE' AND OLD.approved_snapshot_id=NEW.approved_snapshot_id))
   AND m.school_id=NEW.school_id AND m.object_id=NEW.id AND m.object_kind='post' AND m.decision='approved'
   AND p.decision_source=m.decision_source
   AND ((p.decision_source='human' AND m.actor_id=p.moderator_id AND m.content_revision=NEW.content_revision AND m.review_digest IS NOT NULL)
     OR (p.decision_source='automatic' AND m.actor_id IS NULL AND p.moderator_id IS NULL
       AND m.content_revision=NEW.content_revision AND m.policy_revision=p.policy_revision AND m.policy_mode='auto'))
 ) THEN RAISE EXCEPTION 'approved post requires matching publication evidence'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION forum_enqueue_post() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.title,NEW.content,NEW.image_digest,NEW.tags,NEW.audit_status,NEW.visibility,NEW.approved_snapshot_id) IS NOT DISTINCT FROM
 (OLD.title,OLD.content,OLD.image_digest,OLD.tags,OLD.audit_status,OLD.visibility,OLD.approved_snapshot_id) THEN RETURN NEW; END IF;
 PERFORM id FROM schools WHERE id=NEW.school_id FOR UPDATE;
 UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.school_id AND post_id=NEW.id
 AND attempts=0 AND lease_token IS NULL AND delivery_state NOT IN ('accepted','cancelled');
 IF NEW.created_via='seed' THEN RETURN NEW; END IF;
 IF NEW.audit_status='approved' AND NEW.visibility='visible' AND EXISTS(SELECT 1 FROM schools WHERE id=NEW.school_id AND active) THEN
  PERFORM forum_create_source_intent(NEW,'review_publication');
 ELSE
  UPDATE forum_source_versions SET available=false WHERE school_id=NEW.school_id AND post_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION linjian_public_post(item posts) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object('id',item.id,'school_id',item.school_id,'author_id',item.author_id,'title',item.title,'content',item.content,'images',linjian_post_image_urls(item.id),'image_items',linjian_post_image_items(item.id),'image_asset_ids',linjian_post_image_ids(item.id),'tags',item.tags,'audit_status',item.audit_status,'visibility',item.visibility,'browse',item.browse,'revision',item.revision,'display_published_at',item.display_published_at)
$$;

CREATE OR REPLACE FUNCTION linjian_file_references() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v jsonb; ids uuid[] := '{}'; previous uuid[]; asset uuid; object uuid; scope uuid; expected text;
BEGIN
 v := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 object := coalesce((v->>'id')::uuid,(v->>'account_id')::uuid,'00000000-0000-0000-0000-000000000001'::uuid);
 SELECT coalesce(array_agg(asset_id),'{}') INTO previous FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object;

 scope := (v->>'school_id')::uuid;
 IF TG_OP='DELETE' OR (TG_TABLE_NAME='posts' AND v->>'visibility'='deleted') THEN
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
 ELSIF TG_TABLE_NAME='school_resources' THEN
  expected := 'operation_artwork'; ids := array_remove(ARRAY[(v->'image_ref'->>'id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='resource_publications' THEN
  expected := 'operation_artwork'; ids := array_remove(ARRAY[(v->'snapshot'->'image_ref'->>'id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='product_previews' AND v->>'kind'='resource' THEN
  expected := 'operation_artwork'; ids := array_remove(ARRAY[(v->'payload'->'image_ref'->>'id')::uuid],NULL);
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

CREATE OR REPLACE FUNCTION linjian_file_protection_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE asset uuid; f file_assets;
BEGIN
 asset := CASE WHEN TG_OP='DELETE' THEN OLD.asset_id ELSE NEW.asset_id END;
 IF TG_OP='UPDATE' AND NEW.asset_id<>OLD.asset_id THEN
  RAISE EXCEPTION 'Protection asset cannot change' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
 END IF;
 SELECT * INTO STRICT f FROM file_assets WHERE id=asset FOR UPDATE;
 IF TG_OP<>'DELETE' AND NEW.expires_at>now() THEN
  IF f.state<>'ready' THEN
   RAISE EXCEPTION 'File no longer available' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
  END IF;
  IF TG_TABLE_NAME='file_asset_leases' THEN
   IF f.owner_id<>NEW.owner_id OR f.purpose<>'post_image' THEN
    RAISE EXCEPTION 'Invalid draft lease' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
   END IF;
  ELSE
   IF f.school_id IS DISTINCT FROM NEW.school_id OR f.purpose<>'post_image' OR NOT EXISTS(
    SELECT 1 FROM posts p JOIN schools s ON s.id=p.school_id WHERE p.id=NEW.post_id AND p.school_id=NEW.school_id
     AND s.active AND p.visibility='visible' AND p.audit_status='approved'
     AND EXISTS(SELECT 1 FROM post_images i WHERE i.post_id=p.id AND i.asset_id=asset)) THEN
    RAISE EXCEPTION 'Invalid media token' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION forum_post_has_publication_evidence(item posts) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS(SELECT 1 FROM forum_publication_snapshots s JOIN moderation_events m ON m.id=s.moderation_event_id
 WHERE s.id=item.approved_snapshot_id AND s.school_id=item.school_id AND s.post_id=item.id
 AND s.content_revision=item.content_revision AND s.approved_post_revision<=item.revision
 AND s.title=item.title AND s.content=item.content AND s.images=linjian_post_image_urls(item.id) AND s.tags=item.tags
 AND s.decision_source=m.decision_source AND m.school_id=item.school_id AND m.object_id=item.id AND m.object_kind='post' AND m.decision='approved'
 AND m.content_revision=item.content_revision AND m.review_digest IS NOT NULL
 AND ((s.decision_source='human' AND m.actor_id=s.moderator_id)
 OR (s.decision_source='automatic' AND m.actor_id IS NULL AND s.moderator_id IS NULL AND m.policy_revision=s.policy_revision AND m.policy_mode='auto')))
$$;

ALTER TABLE posts DROP COLUMN images;
