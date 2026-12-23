SET LOCAL check_function_bodies = off;

CREATE FUNCTION forum_bind_prepared_source(event uuid, cv uuid, bv uuid, route text) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE o forum_outbox; v source_connection_versions;
BEGIN
 SELECT * INTO STRICT o FROM forum_outbox WHERE id=event FOR UPDATE;
 IF o.connection_version IS NOT NULL THEN
  IF (o.connection_version,o.binding_version,o.route_id) IS DISTINCT FROM (cv,bv,route) THEN RAISE EXCEPTION 'source binding is immutable'; END IF;
  RETURN;
 END IF;
 SELECT * INTO STRICT v FROM source_connection_versions WHERE id=cv;
 IF NOT EXISTS(SELECT 1 FROM school_source_binding_versions WHERE id=bv AND school_id=o.school_id AND connection_version=cv AND route_id=route) THEN RAISE EXCEPTION 'invalid school binding'; END IF;
 UPDATE forum_outbox SET connection_version=cv,binding_version=bv,source_id=v.source_id,source_origin=v.origin,route_id=route,
 delivery_state='preparing_content' WHERE id=event;
END $$;

CREATE FUNCTION forum_binding_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 INSERT INTO school_source_binding_versions(binding_id,school_id,revision,connection_version,source_id,origin,route_id,active,checked_at,actor_id)
 VALUES(NEW.id,NEW.school_id,NEW.revision,NEW.connection_version,NEW.source_id,NEW.origin,NEW.route_id,NEW.active,NEW.checked_at,nullif(current_setting('linjian.source_actor_id',true),'')::uuid);
 IF TG_OP='UPDATE' AND (OLD.origin,OLD.source_id,OLD.route_id) IS DISTINCT FROM (NEW.origin,NEW.source_id,NEW.route_id) THEN
  UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.school_id AND connection_version IS NOT NULL AND attempts=0 AND lease_token IS NULL AND delivery_state NOT IN ('accepted','cancelled');
 END IF;
 UPDATE forum_outbox SET delivery_state=CASE WHEN NOT NEW.active THEN 'paused' WHEN request_body IS NULL THEN 'preparing_content' WHEN last_error IS NULL THEN 'ready' ELSE 'retry_wait' END
 WHERE school_id=NEW.school_id AND connection_version IS NOT NULL AND receipt_id IS NULL AND attempts=0 AND lease_token IS NULL AND delivery_state IN ('ready','retry_wait','paused','preparing_content');
 RETURN NEW;
END $$;

CREATE FUNCTION forum_connection_version_key() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.key_id IS NULL THEN SELECT key_id INTO NEW.key_id FROM source_connections WHERE id=NEW.connection_id; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_create_source_intent(item posts, trigger_kind text) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
DECLARE seq bigint; b school_source_bindings; bv uuid; event uuid:=gen_random_uuid();
BEGIN
 IF trigger_kind NOT IN ('review_publication','manual_recommendation') THEN RAISE EXCEPTION 'invalid trigger'; END IF;
 IF trigger_kind='manual_recommendation' AND (item.created_via='seed' OR EXISTS(SELECT 1 FROM posts WHERE id=item.id AND created_via='seed')) THEN
  RAISE EXCEPTION 'seed_content_not_recommendable' USING ERRCODE='23514';
 END IF;
 PERFORM id FROM schools WHERE id=item.school_id FOR SHARE;
 IF item.admin_author_only OR item.audience<>'public' OR item.audit_status<>'approved' OR item.visibility<>'visible' OR item.approved_snapshot_id IS NULL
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

CREATE FUNCTION forum_decision_details(school uuid, object uuid, kind text, version bigint, status text) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object('decision_source',m.decision_source,
  'decided_at',m.created_at,'moderator_id',m.actor_id)
 FROM (SELECT 1) dummy LEFT JOIN LATERAL (
  SELECT * FROM moderation_events WHERE school_id=school AND object_id=object AND object_kind=kind
   AND content_revision=version AND decision=status
  ORDER BY created_at DESC,id DESC LIMIT 1
 ) m ON true
$$;

CREATE FUNCTION forum_enqueue_post() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.title,NEW.content,NEW.image_digest,NEW.tags,NEW.audit_status,NEW.visibility,NEW.approved_snapshot_id,NEW.audience,NEW.admin_author_only) IS NOT DISTINCT FROM
 (OLD.title,OLD.content,OLD.image_digest,OLD.tags,OLD.audit_status,OLD.visibility,OLD.approved_snapshot_id,OLD.audience,OLD.admin_author_only) THEN RETURN NEW; END IF;
 PERFORM id FROM schools WHERE id=NEW.school_id FOR SHARE;
 UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.school_id AND post_id=NEW.id
 AND attempts=0 AND lease_token IS NULL AND delivery_state NOT IN ('accepted','cancelled');
 IF NEW.admin_author_only THEN
  UPDATE forum_source_versions SET available=false WHERE school_id=NEW.school_id AND post_id=NEW.id;
  UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.school_id AND post_id=NEW.id AND delivery_state NOT IN ('accepted','cancelled');
  RETURN NEW;
 END IF;
 IF NEW.audience<>'public' THEN
  UPDATE forum_source_versions SET available=false WHERE school_id=NEW.school_id AND post_id=NEW.id;
  UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.school_id AND post_id=NEW.id AND delivery_state NOT IN ('accepted','cancelled');
  RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' AND (NEW.title,NEW.content,NEW.image_digest,NEW.tags,NEW.audit_status,NEW.visibility,NEW.approved_snapshot_id) IS NOT DISTINCT FROM
 (OLD.title,OLD.content,OLD.image_digest,OLD.tags,OLD.audit_status,OLD.visibility,OLD.approved_snapshot_id) THEN RETURN NEW; END IF;
 IF NEW.audit_status='approved' AND NEW.visibility='visible' AND EXISTS(SELECT 1 FROM schools WHERE id=NEW.school_id AND active) THEN
  PERFORM forum_create_source_intent(NEW,'review_publication');
 ELSE
  UPDATE forum_source_versions SET available=false WHERE school_id=NEW.school_id AND post_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_enqueue_school() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF OLD.active AND NOT NEW.active THEN
  UPDATE forum_outbox SET delivery_state='cancelled' WHERE school_id=NEW.id AND attempts=0 AND lease_token IS NULL AND delivery_state NOT IN ('accepted','cancelled');
  UPDATE forum_source_versions SET available=false WHERE school_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_events_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN RAISE EXCEPTION 'immutable forum event'; END $$;

CREATE FUNCTION forum_finalize_prepared_source(event uuid, lease uuid, asset uuid, body text, version text) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
DECLARE o forum_outbox; prep forum_publication_preparations; a miniapp_link_assets; attrs jsonb;
BEGIN
 SELECT * INTO STRICT o FROM forum_outbox WHERE id=event FOR UPDATE;
 SELECT * INTO STRICT prep FROM forum_publication_preparations WHERE event_id=event FOR UPDATE;
 IF prep.state<>'generating' OR prep.lease_token IS DISTINCT FROM lease OR prep.lease_until<=now() OR o.request_body IS NOT NULL THEN RETURN false; END IF;
 IF NOT forum_publication_is_current(event) THEN UPDATE forum_outbox SET delivery_state='cancelled' WHERE id=event; RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM school_source_bindings b WHERE b.school_id=o.school_id AND b.active) THEN
  UPDATE forum_publication_preparations SET state='pending',lease_token=NULL,lease_until=NULL,revision=revision+1 WHERE event_id=event; RETURN false;
 END IF;
 IF asset IS NOT NULL THEN
  SELECT * INTO STRICT a FROM miniapp_link_assets WHERE id=asset;
  IF a.app_id IS DISTINCT FROM prep.resolved_policy->>'app_id' OR a.policy IS DISTINCT FROM prep.resolved_policy
  OR a.page_path<>'pages/index/detail' OR a.canonical_query<>('school='||o.school_id||'&id='||o.post_id) THEN RAISE EXCEPTION 'link does not belong to this publication'; END IF;
  IF a.expires_at IS NOT NULL AND a.expires_at<=now()+make_interval(secs=>(prep.resolved_policy->>'min_remaining')::integer) THEN
   UPDATE forum_publication_preparations SET state='retry_wait',next_attempt_at=now()+interval '5 seconds',last_error_code='link_near_expiry',lease_token=NULL,lease_until=NULL,revision=revision+1 WHERE event_id=event; RETURN false;
  END IF;
 ELSIF EXISTS(SELECT 1 FROM posts WHERE id=o.post_id AND created_via='miniapp') THEN RAISE EXCEPTION 'miniapp publication requires a link';
 END IF;
 attrs:=body::jsonb->'data'->'attributes';
 IF body::jsonb->'data'->>'type' IS DISTINCT FROM 'source-events'
 OR body::jsonb->'data'->>'id' IS DISTINCT FROM event::text
 OR attrs->>'event_id' IS DISTINCT FROM event::text OR attrs->>'route_id' IS DISTINCT FROM o.route_id
 OR attrs->'schema_version' IS DISTINCT FROM '2'::jsonb
 OR (attrs->>'occurred_at')::timestamptz IS DISTINCT FROM (o.payload->>'occurred_at')::timestamptz
 OR attrs->>'event_type' IS DISTINCT FROM 'content.upsert'
 OR jsonb_typeof(attrs->'content') IS DISTINCT FROM 'string'
 OR coalesce(length(btrim(attrs->>'content')),0)=0 OR length(attrs->>'content')>200
 OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(attrs) k) IS DISTINCT FROM ARRAY['content','event_id','event_type','occurred_at','route_id','schema_version']
 OR version IS NULL OR version <> 'summary-20-ad-tail-v2' THEN RAISE EXCEPTION 'invalid frozen message'; END IF;
 UPDATE forum_outbox SET payload=attrs,request_body=body,body_sha256=encode(sha256(convert_to(body,'UTF8')),'hex'),message_version=version,frozen_at=now(),delivery_state='ready' WHERE id=event;
 UPDATE forum_publication_preparations SET state='completed',link_asset_id=asset,completed_at=now(),last_error_code=NULL,lease_token=NULL,lease_until=NULL,revision=revision+1 WHERE event_id=event;
 RETURN true;
END $$;

CREATE FUNCTION forum_guard_bound_preparation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF (NEW.projection_version,NEW.publication_snapshot_id) IS DISTINCT FROM (OLD.projection_version,OLD.publication_snapshot_id) THEN RAISE EXCEPTION 'publication intent is immutable'; END IF;
 IF OLD.connection_version IS NOT NULL AND (NEW.connection_version,NEW.binding_version,NEW.source_id,NEW.source_origin,NEW.route_id) IS DISTINCT FROM (OLD.connection_version,OLD.binding_version,OLD.source_id,OLD.source_origin,OLD.route_id) THEN RAISE EXCEPTION 'publication binding is immutable'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_guard_decision() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'moderation evidence is immutable'; END IF;
 IF NEW.object_kind NOT IN ('post','comment') OR NEW.decision NOT IN ('pending','approved','rejected') THEN RAISE EXCEPTION 'invalid moderation decision'; END IF;
 IF NEW.decision_source='human' AND NOT EXISTS(
  SELECT 1 FROM accounts a JOIN schools s ON s.id=NEW.school_id AND s.active
  WHERE a.id=NEW.actor_id AND a.active AND (a.platform_admin OR EXISTS(
   SELECT 1 FROM school_memberships m WHERE m.account_id=a.id AND m.school_id=s.id AND m.role IN ('admin','operator')))
 ) THEN RAISE EXCEPTION 'human decision requires a school moderator'; END IF;
 IF NEW.decision_source='automatic' AND NOT EXISTS(
  SELECT 1 FROM schools WHERE id=NEW.school_id AND active AND revision=NEW.policy_revision
   AND config->>(CASE WHEN NEW.object_kind='post' THEN 'post_audit_mode' ELSE 'comment_audit_mode' END)='auto'
 ) THEN RAISE EXCEPTION 'automatic decision requires active school policy'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_guard_frozen_source() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF OLD.request_body IS NOT NULL AND (NEW.id,NEW.school_id,NEW.post_id,NEW.sequence,NEW.payload,NEW.connection_version,NEW.binding_version,NEW.source_id,NEW.source_origin,NEW.route_id,NEW.schema_version,NEW.signature_version,NEW.request_body,NEW.body_sha256,NEW.frozen_at)
 IS DISTINCT FROM (OLD.id,OLD.school_id,OLD.post_id,OLD.sequence,OLD.payload,OLD.connection_version,OLD.binding_version,OLD.source_id,OLD.source_origin,OLD.route_id,OLD.schema_version,OLD.signature_version,OLD.request_body,OLD.body_sha256,OLD.frozen_at) THEN
 RAISE EXCEPTION 'frozen source identity is immutable';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_guard_message_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF OLD.request_body IS NOT NULL AND NEW.message_version IS DISTINCT FROM OLD.message_version THEN RAISE EXCEPTION 'frozen message version is immutable'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_guard_new_snapshot() RETURNS trigger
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

CREATE FUNCTION forum_guard_post_publication() RETURNS trigger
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

CREATE FUNCTION forum_guard_publication_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'publication evidence is immutable'; END $$;

CREATE FUNCTION forum_guard_source_trigger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.trigger_type IS DISTINCT FROM OLD.trigger_type THEN RAISE EXCEPTION 'source trigger is immutable'; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_guard_source_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'historical source versions are immutable'; END $$;

CREATE FUNCTION forum_invalidate_preparation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.delivery_state='cancelled' THEN
  UPDATE forum_publication_preparations SET state='superseded',revision=revision+1,lease_token=NULL,lease_until=NULL,last_error_code='cancelled'
  WHERE event_id=NEW.id AND state NOT IN ('completed','superseded');
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_post_has_publication_evidence(item posts) RETURNS boolean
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

CREATE FUNCTION forum_publication_is_current(event uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS(SELECT 1 FROM forum_outbox o JOIN forum_publication_snapshots snap ON snap.id=o.publication_snapshot_id
 JOIN posts p ON p.id=o.post_id AND p.school_id=o.school_id JOIN schools s ON s.id=o.school_id
 WHERE o.id=event AND o.delivery_state<>'cancelled' AND s.active AND NOT p.admin_author_only AND p.audience='public' AND p.audit_status='approved' AND p.visibility='visible'
 AND p.approved_snapshot_id=snap.id AND p.content_revision=snap.content_revision)
$$;

CREATE FUNCTION linjian_home_popup_draft_files() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

CREATE FUNCTION linjian_message_advertisement_check_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE advertisement uuid; item school_message_advertisements;
BEGIN
 IF TG_TABLE_NAME='school_message_advertisements' THEN advertisement:=NEW.id; ELSE advertisement:=NEW.advertisement_id; END IF;
 SELECT * INTO STRICT item FROM school_message_advertisements WHERE id=advertisement;
 IF item.current_revision_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM school_message_advertisement_revisions r JOIN school_message_advertisement_decisions d ON d.revision_id=r.id
  WHERE r.id=item.current_revision_id AND r.advertisement_id=item.id AND r.school_id=item.school_id
  AND r.status='approved' AND d.decision='approve' AND d.review_digest=r.review_digest) THEN
  RAISE EXCEPTION 'current advertisement requires approval evidence' USING ERRCODE='23514';
 END IF;
 IF item.deleted_at IS NOT NULL AND EXISTS(SELECT 1 FROM school_message_advertisement_revisions WHERE advertisement_id=item.id AND status IN ('draft','pending')) THEN
  RAISE EXCEPTION 'deleted advertisement has open revisions' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM school_message_advertisement_revisions r LEFT JOIN school_message_advertisement_decisions d ON d.revision_id=r.id
 WHERE r.advertisement_id=item.id AND
 ((r.status IN ('approved','rejected') AND (d.id IS NULL OR d.decision IS DISTINCT FROM CASE r.status WHEN 'approved' THEN 'approve' ELSE 'reject' END OR d.review_digest IS DISTINCT FROM r.review_digest))
 OR (r.status NOT IN ('approved','rejected') AND d.id IS NOT NULL))) THEN
  RAISE EXCEPTION 'advertisement decision mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION linjian_message_advertisement_check_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE event uuid; item forum_outbox; snapshot forum_message_advertisement_snapshots; separator text;
BEGIN
 IF TG_TABLE_NAME='forum_outbox' THEN event:=NEW.id; ELSE event:=NEW.event_id; END IF;
 SELECT * INTO STRICT item FROM forum_outbox WHERE id=event;
 IF TG_TABLE_NAME='forum_message_advertisement_snapshots' AND (item.request_body IS NULL OR item.message_version IS NULL OR item.message_version <> 'summary-20-ad-tail-v2') THEN
  RAISE EXCEPTION 'advertisement snapshot requires a frozen message' USING ERRCODE='23514';
 END IF;
 IF item.request_body IS NULL OR item.message_version IS NULL OR item.message_version <> 'summary-20-ad-tail-v2' THEN RETURN NULL; END IF;
 separator:=E'\n\n';
 SELECT * INTO snapshot FROM forum_message_advertisement_snapshots WHERE event_id=event;
 IF snapshot.event_id IS NULL OR snapshot.composition_version IS DISTINCT FROM item.message_version
 OR snapshot.final_length<>length(item.payload->>'content')
 OR (snapshot.result='applied' AND right(item.payload->>'content',length(snapshot.content)+length(separator)) IS DISTINCT FROM separator||snapshot.content)
 OR (snapshot.revision_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM school_message_advertisement_revisions r
 JOIN school_message_advertisement_decisions d ON d.revision_id=r.id WHERE r.id=snapshot.revision_id
 AND r.status='approved' AND r.content=snapshot.content AND d.decision='approve' AND d.review_digest=r.review_digest)) THEN
  RAISE EXCEPTION 'frozen advertisement snapshot mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION linjian_message_advertisement_config_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'advertisement cannot be deleted physically' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.school_id,NEW.created_by,NEW.created_at) IS DISTINCT FROM (OLD.id,OLD.school_id,OLD.created_by,OLD.created_at)
 OR (OLD.deleted_at IS NOT NULL AND NEW IS DISTINCT FROM OLD) THEN
  RAISE EXCEPTION 'advertisement identity or deletion is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_message_advertisement_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 RAISE EXCEPTION 'advertisement evidence is immutable' USING ERRCODE='23514';
END $$;

CREATE FUNCTION linjian_message_advertisement_revision_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'advertisement revision cannot be deleted' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.school_id,NEW.advertisement_id,NEW.number,NEW.normalization_version,NEW.created_by,NEW.created_at)
 IS DISTINCT FROM (OLD.id,OLD.school_id,OLD.advertisement_id,OLD.number,OLD.normalization_version,OLD.created_by,OLD.created_at)
 OR (OLD.status<>'draft' AND (NEW.content,NEW.review_digest,NEW.submitted_by,NEW.submitted_at)
 IS DISTINCT FROM (OLD.content,OLD.review_digest,OLD.submitted_by,OLD.submitted_at))
 OR (NEW.status IS DISTINCT FROM OLD.status AND NOT
 ((OLD.status='draft' AND NEW.status IN ('pending','withdrawn')) OR (OLD.status='pending' AND NEW.status IN ('approved','rejected','withdrawn')))) THEN
  RAISE EXCEPTION 'invalid advertisement revision change' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_message_advertisement_text_valid(value text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
 SELECT length(value) BETWEEN 1 AND 50
 AND value=btrim(value,U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000')
 AND value !~ U&'[\0001-\001F\007F-\009F\2028\2029\FEFF]'
$$;

CREATE FUNCTION linjian_service_file_references() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

CREATE FUNCTION linjian_service_version_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.config IS DISTINCT FROM NEW.config OR OLD.entry_id<>NEW.entry_id OR OLD.creator_id<>NEW.creator_id
        OR OLD.version_number<>NEW.version_number OR OLD.content_digest<>NEW.content_digest OR OLD.created_at<>NEW.created_at THEN
        RAISE EXCEPTION 'Service version configurations are immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

CREATE FUNCTION linjian_snapshot_images() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 INSERT INTO publication_snapshot_images(school_id,post_id,snapshot_id,asset_id,position)
 SELECT school_id,post_id,NEW.id,asset_id,position FROM post_images WHERE post_id=NEW.post_id;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_snapshot_images_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

ALTER TABLE ONLY school_message_advertisement_revisions
    ADD CONSTRAINT school_message_advertisement_revisions_content_check CHECK (linjian_message_advertisement_text_valid(content));

CREATE TRIGGER aaa_snapshot_images AFTER INSERT ON forum_publication_snapshots FOR EACH ROW EXECUTE FUNCTION linjian_snapshot_images();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON customer_config FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON forum_publication_snapshots FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON operation_entry_versions FOR EACH ROW EXECUTE FUNCTION linjian_service_file_references();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON operation_home_popup_drafts FOR EACH ROW EXECUTE FUNCTION linjian_home_popup_draft_files();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON operation_resource_publications FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE OF image_ref, school_id ON operation_resources FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER forum_binding_history AFTER INSERT OR UPDATE ON school_source_bindings FOR EACH ROW EXECUTE FUNCTION forum_binding_history();

CREATE TRIGGER forum_bound_publication_guard BEFORE UPDATE ON forum_outbox FOR EACH ROW EXECUTE FUNCTION forum_guard_bound_preparation();

CREATE TRIGGER forum_connection_version_key BEFORE INSERT ON source_connection_versions FOR EACH ROW EXECUTE FUNCTION forum_connection_version_key();

CREATE TRIGGER forum_decision_guard BEFORE INSERT OR DELETE OR UPDATE ON moderation_events FOR EACH ROW EXECUTE FUNCTION forum_guard_decision();

CREATE TRIGGER forum_guard_binding_version BEFORE DELETE OR UPDATE ON school_source_binding_versions FOR EACH ROW EXECUTE FUNCTION forum_guard_source_version();

CREATE TRIGGER forum_guard_frozen_source BEFORE UPDATE ON forum_outbox FOR EACH ROW EXECUTE FUNCTION forum_guard_frozen_source();

CREATE TRIGGER forum_guard_message_version BEFORE UPDATE ON forum_outbox FOR EACH ROW EXECUTE FUNCTION forum_guard_message_version();

CREATE TRIGGER forum_guard_source_version BEFORE DELETE OR UPDATE ON source_connection_versions FOR EACH ROW EXECUTE FUNCTION forum_guard_source_version();

CREATE TRIGGER forum_new_snapshot_guard BEFORE INSERT ON forum_publication_snapshots FOR EACH ROW EXECUTE FUNCTION forum_guard_new_snapshot();

CREATE TRIGGER forum_post_outbox AFTER INSERT OR UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION forum_enqueue_post();

CREATE TRIGGER forum_post_publication_guard BEFORE INSERT OR UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION forum_guard_post_publication();

CREATE TRIGGER forum_preparation_invalidation AFTER UPDATE OF delivery_state ON forum_outbox FOR EACH ROW EXECUTE FUNCTION forum_invalidate_preparation();

CREATE TRIGGER forum_recommendation_immutable BEFORE DELETE OR UPDATE ON forum_post_recommendations FOR EACH ROW EXECUTE FUNCTION forum_events_immutable();

CREATE TRIGGER forum_school_outbox AFTER UPDATE OF active ON schools FOR EACH ROW EXECUTE FUNCTION forum_enqueue_school();

CREATE TRIGGER forum_snapshot_immutable BEFORE DELETE OR UPDATE ON forum_publication_snapshots FOR EACH ROW EXECUTE FUNCTION forum_guard_publication_snapshot();

CREATE TRIGGER forum_source_trigger_immutable BEFORE UPDATE ON forum_outbox FOR EACH ROW EXECUTE FUNCTION forum_guard_source_trigger();

CREATE TRIGGER forum_termination_immutable BEFORE DELETE OR UPDATE ON forum_source_terminations FOR EACH ROW EXECUTE FUNCTION forum_events_immutable();

CREATE CONSTRAINT TRIGGER message_advertisement_config_evidence AFTER INSERT OR UPDATE ON school_message_advertisements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_check_evidence();

CREATE TRIGGER message_advertisement_config_guard BEFORE DELETE OR UPDATE ON school_message_advertisements FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_config_guard();

CREATE CONSTRAINT TRIGGER message_advertisement_decision_evidence AFTER INSERT ON school_message_advertisement_decisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_check_evidence();

CREATE TRIGGER message_advertisement_decision_immutable BEFORE DELETE OR UPDATE ON school_message_advertisement_decisions FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_immutable();

CREATE CONSTRAINT TRIGGER message_advertisement_outbox_snapshot AFTER INSERT OR UPDATE ON forum_outbox DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_check_snapshot();

CREATE CONSTRAINT TRIGGER message_advertisement_revision_evidence AFTER INSERT OR UPDATE ON school_message_advertisement_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_check_evidence();

CREATE TRIGGER message_advertisement_revision_guard BEFORE DELETE OR UPDATE ON school_message_advertisement_revisions FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_revision_guard();

CREATE CONSTRAINT TRIGGER message_advertisement_snapshot_evidence AFTER INSERT ON forum_message_advertisement_snapshots DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_check_snapshot();

CREATE TRIGGER message_advertisement_snapshot_immutable BEFORE DELETE OR UPDATE ON forum_message_advertisement_snapshots FOR EACH ROW EXECUTE FUNCTION linjian_message_advertisement_immutable();

CREATE TRIGGER miniapp_link_immutable BEFORE DELETE OR UPDATE ON miniapp_link_assets FOR EACH ROW EXECUTE FUNCTION forum_guard_publication_snapshot();

CREATE TRIGGER operation_resource_publications_immutable BEFORE DELETE OR UPDATE ON operation_resource_publications FOR EACH ROW EXECUTE FUNCTION forum_events_immutable();

CREATE TRIGGER seed_item_immutable BEFORE DELETE OR UPDATE ON post_seed_items FOR EACH ROW EXECUTE FUNCTION forum_events_immutable();

CREATE TRIGGER service_version_immutable BEFORE UPDATE ON operation_entry_versions FOR EACH ROW EXECUTE FUNCTION linjian_service_version_immutable();

CREATE TRIGGER snapshot_images_immutable BEFORE INSERT OR DELETE OR UPDATE ON publication_snapshot_images FOR EACH ROW EXECUTE FUNCTION linjian_snapshot_images_immutable();
