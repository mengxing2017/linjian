CREATE FUNCTION linjian_post_public_at(item posts, visible_at timestamptz) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
 SELECT item.audience='public' AND item.audit_status='approved' AND item.visibility='visible'
 AND (item.created_via<>'seed' OR item.display_published_at<=visible_at)
$$;

CREATE OR REPLACE FUNCTION linjian_post_public(item posts) RETURNS boolean
LANGUAGE sql STABLE PARALLEL SAFE AS $$
 SELECT linjian_post_public_at(item,statement_timestamp())
$$;

CREATE OR REPLACE FUNCTION linjian_guard_seed_post() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE kind text; scope uuid; batch_state text;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.seed_batch_id,NEW.author_id,NEW.display_published_at,NEW.created_at) IS DISTINCT FROM (OLD.seed_batch_id,OLD.author_id,OLD.display_published_at,OLD.created_at) THEN
  RAISE EXCEPTION 'post identity and time are immutable' USING ERRCODE='23514';
 END IF;
 SELECT account_kind,bound_school_id INTO kind,scope FROM accounts WHERE id=NEW.author_id;
 IF NEW.created_via='seed' THEN
  SELECT state INTO batch_state FROM post_seed_batches WHERE id=NEW.seed_batch_id AND school_id=NEW.school_id FOR SHARE;
  IF kind<>'simulated' OR scope IS DISTINCT FROM NEW.school_id OR batch_state IS NULL
   OR (TG_OP='INSERT' AND batch_state<>'preview') THEN
   RAISE EXCEPTION 'invalid seed provenance' USING ERRCODE='23514';
  END IF;
  IF batch_state='revoked' AND (NEW.visibility='visible' OR NEW.audit_status='approved' AND (TG_OP='INSERT' OR OLD.audit_status<>'approved')) THEN
   RAISE EXCEPTION 'revoked seed content cannot be republished' USING ERRCODE='23514';
  END IF;
 ELSIF kind='simulated' THEN
  RAISE EXCEPTION 'simulated author requires seed provenance' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
