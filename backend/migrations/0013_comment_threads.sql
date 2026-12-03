-- Direct parent identity stays immutable; root_id is a separate thread projection.
ALTER TABLE comments ADD COLUMN root_id uuid;
WITH RECURSIVE rooted AS (
 SELECT id,school_id,post_id,id AS root_id,ARRAY[id] AS path FROM comments WHERE parent_id IS NULL
 UNION ALL
 SELECT c.id,c.school_id,c.post_id,r.root_id,r.path||c.id
 FROM comments c JOIN rooted r ON c.parent_id=r.id AND c.school_id=r.school_id AND c.post_id=r.post_id
 WHERE NOT c.id=ANY(r.path) AND cardinality(r.path)<1024
)
UPDATE comments c SET root_id=r.root_id FROM rooted r WHERE r.id=c.id;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM comments WHERE root_id IS NULL) THEN
  RAISE EXCEPTION 'Invalid comment parent chains: missing, cyclic, too deep (1024), or crossing school/post; repair before migration';
 END IF;
END $$;
ALTER TABLE comments ALTER COLUMN root_id SET NOT NULL;
ALTER TABLE comments ADD CONSTRAINT comments_root_id_fkey FOREIGN KEY(root_id) REFERENCES comments(id) DEFERRABLE;
CREATE INDEX comment_thread_replies ON comments(school_id,post_id,root_id,created_at,id);
CREATE INDEX comment_thread_roots ON comments(school_id,post_id,created_at DESC,id DESC) WHERE parent_id IS NULL;

CREATE FUNCTION linjian_comment_root_assign() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_root uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.id,NEW.school_id,NEW.post_id,NEW.parent_id,NEW.root_id) IS DISTINCT FROM (OLD.id,OLD.school_id,OLD.post_id,OLD.parent_id,OLD.root_id) THEN
   RAISE EXCEPTION 'Comment identity and reply relation are immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.parent_id IS NULL THEN NEW.root_id:=NEW.id;
 ELSE
  SELECT root_id INTO parent_root FROM comments WHERE id=NEW.parent_id AND school_id=NEW.school_id AND post_id=NEW.post_id FOR KEY SHARE;
  -- Exact versioned snapshots may restore children before parents; deferred validation follows.
  NEW.root_id:=coalesce(parent_root,NEW.root_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER comment_root_assign BEFORE INSERT OR UPDATE ON comments FOR EACH ROW EXECUTE FUNCTION linjian_comment_root_assign();
CREATE FUNCTION linjian_comment_root_validate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE reached_root boolean;
BEGIN
 WITH RECURSIVE chain AS (
  SELECT c.id,c.parent_id,ARRAY[c.id] AS path FROM comments c WHERE c.id=NEW.id
  UNION ALL
  SELECT p.id,p.parent_id,c.path||p.id FROM chain c JOIN comments p ON p.id=c.parent_id
  WHERE p.school_id=NEW.school_id AND p.post_id=NEW.post_id AND NOT p.id=ANY(c.path) AND cardinality(c.path)<1024
 )
 SELECT EXISTS(SELECT 1 FROM chain WHERE id=NEW.root_id AND parent_id IS NULL) INTO reached_root;
 IF NOT reached_root THEN
  RAISE EXCEPTION 'Invalid, cyclic, or too deep comment parent chain (1024)' USING ERRCODE='23514';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM comments r WHERE r.id=NEW.root_id AND r.school_id=NEW.school_id AND r.post_id=NEW.post_id AND r.parent_id IS NULL AND r.root_id=r.id)
 OR (NEW.parent_id IS NULL AND NEW.root_id<>NEW.id)
 OR (NEW.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM comments p WHERE p.id=NEW.parent_id AND p.school_id=NEW.school_id AND p.post_id=NEW.post_id AND p.root_id=NEW.root_id)) THEN
  RAISE EXCEPTION 'Invalid comment thread relation' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER comment_root_validate AFTER INSERT OR UPDATE ON comments DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION linjian_comment_root_validate();

-- A small delivery ledger prevents re-approval/retry from duplicating recipients,
-- preserving existing notifications and never sending historical replies.
CREATE TABLE comment_notification_deliveries (
 school_id uuid NOT NULL REFERENCES schools(id) DEFERRABLE,
 comment_id uuid NOT NULL REFERENCES comments(id) DEFERRABLE,
 account_id uuid NOT NULL REFERENCES accounts(id) DEFERRABLE,
 PRIMARY KEY(school_id,comment_id,account_id)
);
INSERT INTO comment_notification_deliveries(school_id,comment_id,account_id)
SELECT DISTINCT n.school_id,n.object_id,n.account_id FROM notifications n JOIN comments c ON c.id=n.object_id AND c.school_id=n.school_id WHERE n.kind='comment';

CREATE FUNCTION linjian_comment_notifications(comment_uuid uuid) RETURNS void LANGUAGE sql AS $$
 WITH recipients AS (
  SELECT c.school_id,c.id AS comment_id,c.author_id AS sender,p.author_id AS recipient
  FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
  WHERE c.id=comment_uuid AND c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted
  UNION
  SELECT c.school_id,c.id,c.author_id,parent.author_id
  FROM comments c JOIN comments parent ON parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id
  WHERE c.id=comment_uuid AND c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted
 ), delivered AS (
  INSERT INTO comment_notification_deliveries(school_id,comment_id,account_id)
  SELECT DISTINCT r.school_id,r.comment_id,r.recipient FROM recipients r JOIN accounts a ON a.id=r.recipient
  WHERE r.recipient<>r.sender AND a.lifecycle_state='active'
  ON CONFLICT DO NOTHING RETURNING *
 )
 INSERT INTO notifications(id,school_id,account_id,kind,object_id)
 SELECT gen_random_uuid(),school_id,account_id,'comment',comment_id FROM delivered;
$$;

-- Only public direct-parent content is included, independently of management permissions.
CREATE FUNCTION linjian_comment_document(c comments) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT to_jsonb(c)||jsonb_build_object(
  'author_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=c.author_id),(SELECT display_name FROM accounts WHERE id=c.author_id)),
  'reply_context',CASE WHEN c.parent_id IS NULL THEN NULL ELSE coalesce((
   SELECT jsonb_build_object('state','available','id',parent.id,'author_id',parent.author_id,'author_name',coalesce(u.nickname,a.display_name),'excerpt',parent.content)
   FROM comments parent JOIN accounts a ON a.id=parent.author_id LEFT JOIN miniapp_users u ON u.account_id=a.id
   JOIN posts p ON p.id=parent.post_id AND p.school_id=parent.school_id
   JOIN accounts owner ON owner.id=p.author_id AND owner.lifecycle_state='active'
   WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id
    AND parent.audit_status='approved' AND parent.visibility='visible' AND NOT parent.deleted
    AND a.lifecycle_state='active' AND p.audit_status='approved' AND p.visibility='visible'
  ),jsonb_build_object('state','unavailable')) END
 );
$$;

-- Preserve the existing recursive privacy rules and normalize new nested contexts.
CREATE OR REPLACE FUNCTION linjian_privacy_apply(document jsonb, accounts_map jsonb, posts_map jsonb, comments_map jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE result jsonb; field record; subject text; private boolean := false; related_private boolean := false;
BEGIN
 IF jsonb_typeof(document)='array' THEN
  SELECT coalesce(jsonb_agg(linjian_privacy_apply(value, accounts_map, posts_map, comments_map)),'[]') INTO result FROM jsonb_array_elements(document);
  RETURN result;
 END IF;
 IF jsonb_typeof(document)<>'object' THEN RETURN document; END IF;
 subject:=coalesce(document->>'_privacy_subject_id',document->>'author_id',document->>'account_id',document->>'actor_id',document->>'id');
 IF subject IS NOT NULL THEN
  private:=accounts_map ? subject;
 END IF;
 IF NOT private AND document ? 'id' THEN
  subject:=coalesce(posts_map->>(document->>'id'),comments_map->>(document->>'id'));
  private:=subject IS NOT NULL;
 END IF;
 result:='{}';
 related_private:=coalesce(posts_map ? coalesce(document->>'post_id',document->>'object_id'),false) OR coalesce(comments_map ? (document->>'object_id'),false) OR coalesce(accounts_map ? (document->>'object_id'),false);
 FOR field IN SELECT key,value FROM jsonb_each(document) LOOP
  IF field.key='_privacy_subject_id' THEN CONTINUE;
  ELSIF private AND field.key='attributes' AND jsonb_typeof(field.value)='object' THEN
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(field.value||jsonb_build_object('_privacy_subject_id',subject), accounts_map, posts_map, comments_map));
  ELSIF related_private AND field.key='reply_context' THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN jsonb_typeof(field.value)='object' THEN '{"state":"unavailable"}'::jsonb ELSE 'null'::jsonb END);
  ELSIF related_private AND field.key='root' THEN
   result:=result||jsonb_build_object(field.key,'null'::jsonb);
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
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(field.value, accounts_map, posts_map, comments_map));
  END IF;
 END LOOP;
 IF result->'reply_context'->>'account_state'='cancelled' THEN
  result:=jsonb_set(result,'{reply_context}','{"state":"unavailable"}'::jsonb);
 END IF;
 IF result->'root'->>'account_state'='cancelled' THEN
  result:=jsonb_set(result,'{root}','null'::jsonb);
 END IF;
 IF private THEN result:=result||jsonb_build_object('account_state','cancelled'); END IF;
 RETURN result;
END $$;


CREATE FUNCTION linjian_comment_readable(c comments, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT c.deleted AND c.visibility='visible' AND (c.audit_status='approved' OR c.author_id=viewer)
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=c.author_id AND a.lifecycle_state='active');
$$;
CREATE FUNCTION linjian_comment_thread(r comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',r.id,'school_id',r.school_id,'post_id',r.post_id,
  'root',CASE WHEN linjian_comment_readable(r,viewer) THEN linjian_comment_document(r) ELSE NULL END,
  'reply_count',(SELECT count(*) FROM comments c WHERE c.root_id=r.id AND c.id<>r.id AND c.school_id=r.school_id AND c.post_id=r.post_id AND c.audit_status='approved' AND linjian_comment_readable(c,viewer)),
  'replies',coalesce((SELECT jsonb_agg(doc ORDER BY created_at,id) FROM (
   SELECT linjian_comment_document(c) AS doc,c.created_at,c.id FROM comments c WHERE c.root_id=r.id AND c.id<>r.id AND c.school_id=r.school_id AND c.post_id=r.post_id AND linjian_comment_readable(c,viewer)
   ORDER BY c.created_at,c.id LIMIT 2
  ) preview),'[]'::jsonb));
$$;
