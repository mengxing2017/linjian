ALTER TABLE accounts ADD COLUMN lifecycle_state text NOT NULL DEFAULT 'active'
    CHECK (lifecycle_state IN ('active','closing','cancelled'));
ALTER TABLE accounts ADD COLUMN closing_at timestamptz;
ALTER TABLE accounts ADD COLUMN cancelled_at timestamptz;
CREATE INDEX accounts_lifecycle ON accounts(lifecycle_state,id) WHERE lifecycle_state<>'active';

CREATE TABLE miniapp_registration_blocks (
    id uuid PRIMARY KEY,
    source_account_id uuid,
    origin text NOT NULL CHECK (origin IN ('account_ban','platform','backfill')),
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
    reason text NOT NULL,
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    revoked_by uuid,
    revoke_reason text,
    revision bigint NOT NULL DEFAULT 1,
    CHECK ((status='revoked')=(revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX registration_block_source ON miniapp_registration_blocks(source_account_id)
    WHERE status='active' AND origin IN ('account_ban','backfill');
CREATE UNIQUE INDEX registration_block_platform_source ON miniapp_registration_blocks(source_account_id)
    WHERE status='active' AND origin='platform';
CREATE TABLE miniapp_registration_block_keys (
    block_id uuid NOT NULL REFERENCES miniapp_registration_blocks(id),
    app_id text NOT NULL,
    key_version text NOT NULL,
    fingerprint text NOT NULL,
    PRIMARY KEY(block_id,app_id,key_version)
);
CREATE INDEX registration_block_lookup ON miniapp_registration_block_keys(app_id,key_version,fingerprint);

CREATE TABLE account_cancellation_challenges (
    token_hash text PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
    consumed_at timestamptz,
    receipt_expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE TABLE account_cancellation_requests (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL UNIQUE REFERENCES accounts(id),
    request_key uuid NOT NULL,
    notice_version text NOT NULL,
    phase text NOT NULL DEFAULT 'processing' CHECK (phase IN ('processing','manual_review','completed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    completed_at timestamptz,
    UNIQUE(account_id,request_key)
);
CREATE TABLE account_cancellation_jobs (
    request_id uuid PRIMARY KEY REFERENCES account_cancellation_requests(id),
    attempts integer NOT NULL DEFAULT 0,
    next_retry_at timestamptz NOT NULL DEFAULT now(),
    last_error_code text,
    completed_at timestamptz
);

CREATE FUNCTION linjian_guard_account_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.lifecycle_state<>'active' AND
    (NEW.lifecycle_state='active' OR NEW.active OR NEW.password_hash IS NOT NULL OR NEW.wx_openid IS NOT NULL OR NEW.platform_admin) THEN
  RAISE EXCEPTION 'cancelled account cannot be restored' USING ERRCODE='23514';
 END IF;
 IF OLD.lifecycle_state='cancelled' AND NEW.lifecycle_state<>'cancelled' THEN
  RAISE EXCEPTION 'cancelled account is terminal' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER account_lifecycle_terminal BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION linjian_guard_account_lifecycle();

CREATE OR REPLACE FUNCTION linjian_session_valid(s sessions) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT s.expires_at>now()
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=s.account_id AND a.active AND a.lifecycle_state='active')
 AND CASE WHEN s.kind='admin_browser' THEN s.last_seen_at>now()-interval '30 minutes'
 ELSE EXISTS(SELECT 1 FROM miniapp_session_families f WHERE f.id=s.family_id AND f.account_id=s.account_id
 AND f.revoked_at IS NULL AND f.idle_expires_at>now() AND f.expires_at>now()) END
$$;

CREATE FUNCTION linjian_privacy_projection(document jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; field record; subject text; private boolean := false; related_private boolean := false;
BEGIN
 IF jsonb_typeof(document)='array' THEN
  SELECT coalesce(jsonb_agg(linjian_privacy_projection(value)),'[]') INTO result FROM jsonb_array_elements(document);
  RETURN result;
 END IF;
 IF jsonb_typeof(document)<>'object' THEN RETURN document; END IF;
 subject:=coalesce(document->>'_privacy_subject_id',document->>'author_id',document->>'account_id',document->>'actor_id',document->>'id');
 IF subject IS NOT NULL THEN
  SELECT EXISTS(SELECT 1 FROM accounts WHERE id::text=subject AND lifecycle_state<>'active') INTO private;
 END IF;
 IF NOT private AND document ? 'id' THEN
  SELECT candidate.author_id INTO subject FROM (
   SELECT p.author_id::text FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.id::text=document->>'id' AND a.lifecycle_state<>'active'
   UNION ALL
   SELECT c.author_id::text FROM comments c JOIN accounts a ON a.id=c.author_id WHERE c.id::text=document->>'id' AND a.lifecycle_state<>'active'
  ) candidate LIMIT 1;
  private:=subject IS NOT NULL;
 END IF;
 result:='{}';
 SELECT EXISTS(SELECT 1 FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.id::text=coalesce(document->>'post_id',document->>'object_id') AND a.lifecycle_state<>'active')
 OR EXISTS(SELECT 1 FROM comments c JOIN accounts a ON a.id=c.author_id WHERE c.id::text=document->>'object_id' AND a.lifecycle_state<>'active')
 OR EXISTS(SELECT 1 FROM accounts a WHERE a.id::text=document->>'object_id' AND a.lifecycle_state<>'active') INTO related_private;
 FOR field IN SELECT key,value FROM jsonb_each(document) LOOP
  IF field.key='_privacy_subject_id' THEN CONTINUE;
  ELSIF private AND field.key='attributes' AND jsonb_typeof(field.value)='object' THEN
   result:=result||jsonb_build_object(field.key,linjian_privacy_projection(field.value||jsonb_build_object('_privacy_subject_id',subject)));
  ELSIF related_private AND field.key IN ('post_display_label','content','title','body','text','excerpt','summary','review_note','reason','resolution','result_reason') THEN
   result:=result||jsonb_build_object(field.key,'内容隐私处理中');
  ELSIF (private OR related_private) AND field.key='message' THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN jsonb_typeof(field.value)='string' THEN to_jsonb('内容隐私处理中'::text) ELSE 'null'::jsonb END);
  ELSIF private AND field.key='tags' THEN
   result:=result||jsonb_build_object(field.key,'[]'::jsonb);
  ELSIF (private OR related_private) AND field.key IN ('detail','publication','preparation','payload','request_body','receipt_summary','cover_image','link','content_snapshot') THEN
   result:=result||jsonb_build_object(field.key,'null'::jsonb);
  ELSIF private AND field.key IN ('author_id','account_id','actor_id','avatar_url','avatar_asset_id','mobile','phone','masked_phone','username','school_name','declared_student_name','declared_student_number','submitted_ip','documents','history','detail','images','image_asset_ids','image_items','image_previews','cover','source_projection','author_avatar','author_avatar_url') THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN field.key IN ('images','image_asset_ids','image_items','image_previews','documents','history') THEN '[]'::jsonb ELSE 'null'::jsonb END);
  ELSIF private AND field.key='contact' THEN
   result:=result||jsonb_build_object(field.key,'');
  ELSIF private AND field.key IN ('nickname','display_name','author_nickname','author_name') THEN
   result:=result||jsonb_build_object(field.key,'账号已注销');
  ELSIF private AND field.key IN ('content','title','display_label','post_display_label','body','text','message','excerpt','summary','review_note','reason','resolution','result_reason') THEN
   result:=result||jsonb_build_object(field.key,'内容隐私处理中');
  ELSE
   result:=result||jsonb_build_object(field.key,linjian_privacy_projection(field.value));
  END IF;
 END LOOP;
 IF private THEN result:=result||jsonb_build_object('account_state','cancelled'); END IF;
 RETURN result;
END $$;

ALTER FUNCTION linjian_post_document(posts) RENAME TO linjian_private_post_document;
CREATE FUNCTION linjian_post_document(item posts) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT linjian_privacy_projection(linjian_private_post_document(item))
$$;
