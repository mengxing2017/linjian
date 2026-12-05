ALTER TABLE forum_message_advertisement_snapshots
    DROP CONSTRAINT forum_message_advertisement_snapshots_composition_version_check,
    DROP CONSTRAINT forum_message_advertisement_snapshots_check,
    ADD CONSTRAINT forum_message_advertisement_snapshots_composition_version_check
        CHECK (composition_version IN ('summary-20-ad-tail-v1', 'summary-20-ad-tail-v2')),
    ADD CONSTRAINT forum_message_advertisement_snapshots_check CHECK (
        (result = 'no_approved_advertisement'
            AND advertisement_id IS NULL AND revision_id IS NULL AND content IS NULL
            AND base_length = final_length)
        OR (result = 'applied'
            AND advertisement_id IS NOT NULL AND revision_id IS NOT NULL AND content IS NOT NULL
            AND final_length = base_length + length(content)
                + CASE composition_version WHEN 'summary-20-ad-tail-v2' THEN 2 ELSE 1 END)
        OR (result = 'message_budget_exceeded'
            AND advertisement_id IS NOT NULL AND revision_id IS NOT NULL AND content IS NOT NULL
            AND base_length + length(content)
                + CASE composition_version WHEN 'summary-20-ad-tail-v2' THEN 2 ELSE 1 END > 200
            AND base_length = final_length)
    );

CREATE OR REPLACE FUNCTION forum_finalize_prepared_source(event uuid, lease uuid, asset uuid, body text, version text) RETURNS boolean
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
 OR version IS NULL OR version NOT IN ('summary-20-ad-tail-v1', 'summary-20-ad-tail-v2') THEN RAISE EXCEPTION 'invalid frozen message'; END IF;
 UPDATE forum_outbox SET payload=attrs,request_body=body,body_sha256=encode(sha256(convert_to(body,'UTF8')),'hex'),message_version=version,frozen_at=now(),delivery_state='ready' WHERE id=event;
 UPDATE forum_publication_preparations SET state='completed',link_asset_id=asset,completed_at=now(),last_error_code=NULL,lease_token=NULL,lease_until=NULL,revision=revision+1 WHERE event_id=event;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION linjian_message_advertisement_check_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE event uuid; item forum_outbox; snapshot forum_message_advertisement_snapshots; separator text;
BEGIN
 IF TG_TABLE_NAME='forum_outbox' THEN event:=NEW.id; ELSE event:=NEW.event_id; END IF;
 SELECT * INTO STRICT item FROM forum_outbox WHERE id=event;
 IF TG_TABLE_NAME='forum_message_advertisement_snapshots' AND (item.request_body IS NULL OR item.message_version IS NULL OR item.message_version NOT IN ('summary-20-ad-tail-v1', 'summary-20-ad-tail-v2')) THEN
  RAISE EXCEPTION 'advertisement snapshot requires a frozen message' USING ERRCODE='23514';
 END IF;
 IF item.request_body IS NULL OR item.message_version IS NULL OR item.message_version NOT IN ('summary-20-ad-tail-v1', 'summary-20-ad-tail-v2') THEN RETURN NULL; END IF;
 separator:=CASE item.message_version WHEN 'summary-20-ad-tail-v2' THEN E'\n\n' ELSE E'\n' END;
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
