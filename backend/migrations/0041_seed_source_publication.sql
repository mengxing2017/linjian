CREATE OR REPLACE FUNCTION forum_create_source_intent(item posts, trigger_kind text) RETURNS uuid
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

CREATE OR REPLACE FUNCTION forum_enqueue_post() RETURNS trigger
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

DO $$
DECLARE
    updated_catalog jsonb;
BEGIN
    SELECT jsonb_agg(
        CASE WHEN definition->>'key' = 'content.simulation.manage' THEN
            jsonb_set(definition, '{description}', to_jsonb('学校管理员及运营发布和管理仿真帖子、模拟作者与批次；审核、人工推荐与来源重试另需权限'::text))
        ELSE definition END ORDER BY position
    ) INTO updated_catalog
    FROM jsonb_array_elements(forum_permission_catalog()) WITH ORDINALITY AS entry(definition, position);

    EXECUTE format(
        'CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', updated_catalog)
    );
END $$;
