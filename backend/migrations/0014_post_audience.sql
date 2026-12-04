-- Author audience is independent of audit and governance. Historical rows stay public.
ALTER TABLE posts ADD COLUMN audience text NOT NULL DEFAULT 'public';
ALTER TABLE posts ADD CONSTRAINT posts_audience_check CHECK (audience IN ('public','author_only'));

CREATE FUNCTION linjian_post_public(item posts) RETURNS boolean LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT item.audience='public' AND item.audit_status='approved' AND item.visibility='visible'
$$;

CREATE OR REPLACE FUNCTION linjian_public_post(item posts) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object('id',item.id,'school_id',item.school_id,'author_id',item.author_id,'title',item.title,'content',item.content,'images',linjian_post_image_urls(item.id),'image_items',linjian_post_image_items(item.id),'image_asset_ids',linjian_post_image_ids(item.id),'tags',item.tags,'audit_status',item.audit_status,'visibility',item.visibility,'audience',item.audience,'browse',item.browse,'is_top',item.is_top,'revision',item.revision,'display_published_at',item.display_published_at)||linjian_author_avatar(item.author_id,item.school_id,'posts',item.id)
$$;

CREATE OR REPLACE FUNCTION forum_create_source_intent(item posts, trigger_kind text) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
DECLARE seq bigint; b school_source_bindings; bv uuid; event uuid:=gen_random_uuid();
BEGIN
 IF item.created_via='seed' OR EXISTS(SELECT 1 FROM posts WHERE id=item.id AND created_via='seed') THEN RAISE EXCEPTION 'seed_content_not_recommendable' USING ERRCODE='23514'; END IF;
 IF trigger_kind NOT IN ('review_publication','manual_recommendation') THEN RAISE EXCEPTION 'invalid trigger'; END IF;
 PERFORM id FROM schools WHERE id=item.school_id FOR UPDATE;
 IF item.audience<>'public' OR item.audit_status<>'approved' OR item.visibility<>'visible' OR item.approved_snapshot_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM schools WHERE id=item.school_id AND active) THEN RAISE EXCEPTION 'publication not eligible'; END IF;
 IF NOT forum_post_has_publication_evidence(item) THEN RAISE EXCEPTION 'publication evidence mismatch'; END IF;
 INSERT INTO forum_source_versions(school_id,post_id,sequence,available) VALUES(item.school_id,item.id,1,true)
 ON CONFLICT(school_id,post_id) DO UPDATE SET sequence=forum_source_versions.sequence+1,available=true,delivery_intent=true RETURNING sequence INTO seq;
 SELECT sb.* INTO b FROM school_source_bindings sb JOIN source_active_configuration ac ON ac.connection_id=sb.connection_id WHERE sb.school_id=item.school_id FOR SHARE OF sb,ac;
 IF b.id IS NOT NULL THEN SELECT id INTO bv FROM school_source_binding_versions WHERE binding_id=b.id AND revision=b.revision; END IF;
 INSERT INTO forum_outbox(id,school_id,post_id,sequence,payload,schema_version,signature_version,delivery_state,publication_snapshot_id,projection_version,trigger_type)
 VALUES(event,item.school_id,item.id,seq,jsonb_build_object('event_id',event,'schema_version',2,'event_type','content.upsert','occurred_at',now()),2,2,'waiting_binding',item.approved_snapshot_id,'message_v1',trigger_kind);
 INSERT INTO forum_publication_preparations(event_id,snapshot_id) VALUES(event,item.approved_snapshot_id);
 IF b.id IS NOT NULL THEN PERFORM forum_bind_prepared_source(event,b.connection_version,bv,b.route_id); END IF;
 IF b.id IS NOT NULL AND NOT b.active THEN UPDATE forum_outbox SET delivery_state='paused' WHERE id=event; END IF;
 RETURN event;
END $$;

CREATE OR REPLACE FUNCTION forum_enqueue_post() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.title,NEW.content,NEW.image_digest,NEW.tags,NEW.audit_status,NEW.visibility,NEW.approved_snapshot_id,NEW.audience) IS NOT DISTINCT FROM
 (OLD.title,OLD.content,OLD.image_digest,OLD.tags,OLD.audit_status,OLD.visibility,OLD.approved_snapshot_id,OLD.audience) THEN RETURN NEW; END IF;
 PERFORM id FROM schools WHERE id=NEW.school_id FOR UPDATE;
 UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.school_id AND post_id=NEW.id
 AND attempts=0 AND lease_token IS NULL AND delivery_state NOT IN ('accepted','cancelled');
 IF NEW.audience<>'public' THEN
  UPDATE forum_source_versions SET available=false WHERE school_id=NEW.school_id AND post_id=NEW.id;
  UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.school_id AND post_id=NEW.id AND delivery_state NOT IN ('accepted','cancelled');
  RETURN NEW;
 END IF;
 -- A range-only change never creates or revives a content intent.
 IF TG_OP='UPDATE' AND (NEW.title,NEW.content,NEW.image_digest,NEW.tags,NEW.audit_status,NEW.visibility,NEW.approved_snapshot_id) IS NOT DISTINCT FROM
 (OLD.title,OLD.content,OLD.image_digest,OLD.tags,OLD.audit_status,OLD.visibility,OLD.approved_snapshot_id) THEN RETURN NEW; END IF;
 IF NEW.created_via='seed' THEN RETURN NEW; END IF;
 IF NEW.audit_status='approved' AND NEW.visibility='visible' AND EXISTS(SELECT 1 FROM schools WHERE id=NEW.school_id AND active) THEN
  PERFORM forum_create_source_intent(NEW,'review_publication');
 ELSE
  UPDATE forum_source_versions SET available=false WHERE school_id=NEW.school_id AND post_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION forum_publication_is_current(event uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS(SELECT 1 FROM forum_outbox o JOIN forum_publication_snapshots snap ON snap.id=o.publication_snapshot_id
 JOIN posts p ON p.id=o.post_id AND p.school_id=o.school_id JOIN schools s ON s.id=o.school_id
 WHERE o.id=event AND o.delivery_state<>'cancelled' AND s.active AND p.audience='public' AND p.audit_status='approved' AND p.visibility='visible'
 AND p.approved_snapshot_id=snap.id AND p.content_revision=snap.content_revision)
$$;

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
     AND s.active AND p.audience='public' AND p.visibility='visible' AND p.audit_status='approved'
     AND EXISTS(SELECT 1 FROM post_images i WHERE i.post_id=p.id AND i.asset_id=asset)) THEN
    RAISE EXCEPTION 'Invalid media token' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION linjian_comment_publicly_readable(c comments, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM posts p WHERE p.id=c.post_id AND p.school_id=c.school_id AND p.visibility<>'deleted' AND (p.author_id=viewer OR linjian_post_public(p))) AND NOT c.deleted AND c.visibility='visible' AND (c.audit_status='approved' OR c.author_id=viewer)
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=c.author_id AND a.lifecycle_state='active');
$$;
CREATE OR REPLACE FUNCTION linjian_comment_document(c comments) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(c)||jsonb_build_object(
  'author_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=c.author_id),(SELECT display_name FROM accounts WHERE id=c.author_id)),
  'reply_context',CASE WHEN c.parent_id IS NULL THEN NULL ELSE coalesce((
   SELECT jsonb_build_object('state','available','id',parent.id,'author_id',parent.author_id,'author_name',coalesce(u.nickname,a.display_name),'excerpt',parent.content)
   FROM comments parent JOIN accounts a ON a.id=parent.author_id LEFT JOIN miniapp_users u ON u.account_id=a.id
   JOIN posts p ON p.id=parent.post_id AND p.school_id=parent.school_id
   JOIN accounts owner ON owner.id=p.author_id AND owner.lifecycle_state='active'
   WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id
    AND parent.audit_status='approved' AND parent.visibility='visible' AND NOT parent.deleted
    AND a.lifecycle_state='active' AND linjian_post_public(p)
  ),jsonb_build_object('state','unavailable')) END
 )||linjian_author_avatar(c.author_id,c.school_id,'comments',c.id);
$$;

-- Private authors retain read-only, viewer-filtered historical reply context.
CREATE OR REPLACE FUNCTION linjian_comment_document(c comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT linjian_comment_document(c) || jsonb_build_object(
  'reply_context',CASE WHEN c.parent_id IS NULL THEN NULL
   WHEN EXISTS(SELECT 1 FROM comments parent WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id AND parent.audit_status='approved' AND linjian_comment_publicly_readable(parent,viewer))
    AND linjian_comment_disliked(c.school_id,c.parent_id,viewer)
   THEN jsonb_build_object('state','personally_hidden','id',c.parent_id)
   ELSE coalesce((
    SELECT jsonb_build_object('state','available','id',parent.id,'author_id',parent.author_id,'author_name',coalesce(u.nickname,a.display_name),'excerpt',parent.content)
    FROM comments parent JOIN accounts a ON a.id=parent.author_id LEFT JOIN miniapp_users u ON u.account_id=a.id
    WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id
      AND parent.audit_status='approved' AND linjian_comment_readable(parent,viewer)
   ),jsonb_build_object('state','unavailable')) END)||linjian_author_avatar(c.author_id,c.school_id,'comments',c.id);
$$;
