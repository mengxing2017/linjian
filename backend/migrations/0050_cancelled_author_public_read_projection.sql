CREATE FUNCTION linjian_privacy_apply(document jsonb, accounts_map jsonb, posts_map jsonb, comments_map jsonb, public_post_schools jsonb, public_comment_schools jsonb, post_attributes boolean DEFAULT false, comment_attributes boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE result jsonb; field record; subject text; post_fields jsonb; comment_fields jsonb;
 private boolean := false; related_private boolean := false; public_post_text boolean := false; public_comment_text boolean := false; public_root boolean := false; public_quote boolean := false;
BEGIN
 IF jsonb_typeof(document)='array' THEN
  SELECT coalesce(jsonb_agg(linjian_privacy_apply(value,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools)),'[]') INTO result FROM jsonb_array_elements(document);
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
 post_fields:=CASE WHEN document->>'type' IN ('posts','post-summaries','post-management','post-reviews') THEN document->'attributes'
  WHEN NOT (document ? 'attributes') THEN document END;
 public_post_text:=post_attributes OR coalesce(
  public_post_schools->>(document->>'id')=post_fields->>'school_id'
  AND post_fields->>'audit_status'='approved' AND post_fields->>'visibility'='visible'
  AND coalesce(post_fields->>'audience','public')='public'
  AND coalesce(post_fields->>'admin_author_only','false')='false',false);
 comment_fields:=CASE WHEN document->>'type'='comments' THEN document->'attributes'
  WHEN NOT (document ? 'attributes') THEN document END;
 public_comment_text:=comment_attributes OR coalesce(
  public_comment_schools->>(document->>'id')=comment_fields->>'school_id'
  AND comment_fields->>'audit_status'='approved' AND comment_fields->>'visibility'='visible'
  AND comment_fields->'deleted'='false'::jsonb,false);
 public_root:=coalesce(public_comment_schools->>(document->'root'->>'id')=document->>'school_id'
  AND document->'root'->>'post_id'=document->>'post_id' AND document ? 'root_state',false);
 public_quote:=public_comment_text AND coalesce(
  public_comment_schools->>(document->'reply_context'->>'id')=document->>'school_id'
  AND document->'reply_context'->>'id'=document->>'parent_id'
  AND document->'reply_context'->>'state'='available',false);
 result:='{}';
 related_private:=coalesce(posts_map ? coalesce(document->>'post_id',document->>'object_id'),false) OR coalesce(comments_map ? (document->>'object_id'),false) OR coalesce(accounts_map ? (document->>'object_id'),false);
 FOR field IN SELECT key,value FROM jsonb_each(document) LOOP
  IF field.key='_privacy_subject_id' THEN CONTINUE;
  ELSIF (private OR public_comment_text) AND field.key='attributes' AND jsonb_typeof(field.value)='object' THEN
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(
    CASE WHEN private THEN field.value||jsonb_build_object('_privacy_subject_id',subject) ELSE field.value END,
    accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools,public_post_text,public_comment_text));
  ELSIF public_post_text AND NOT related_private AND field.key IN ('title','content','display_label','excerpt') AND jsonb_typeof(field.value)='string' THEN
   result:=result||jsonb_build_object(field.key,field.value);
  ELSIF public_comment_text AND field.key IN ('content','excerpt') AND jsonb_typeof(field.value)='string' THEN
   result:=result||jsonb_build_object(field.key,field.value);
  ELSIF public_quote AND field.key='reply_context' THEN
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(field.value,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools,false,true));
  ELSIF related_private AND NOT public_comment_text AND field.key='reply_context' THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN jsonb_typeof(field.value)='object' THEN '{"state":"unavailable"}'::jsonb ELSE 'null'::jsonb END);
  ELSIF related_private AND NOT public_root AND field.key='root' THEN
   result:=result||jsonb_build_object(field.key,'null'::jsonb);
  ELSIF related_private AND field.key IN ('post_display_label','content','title','body','text','excerpt','summary','review_note','reason','resolution','result_reason') THEN
   result:=result||jsonb_build_object(field.key,'内容隐私处理中');
  ELSIF (private OR related_private) AND field.key='message' THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN jsonb_typeof(field.value)='string' THEN to_jsonb('内容隐私处理中'::text) ELSE 'null'::jsonb END);
  ELSIF private AND field.key='image_count' AND document ? 'image_previews' THEN
   result:=result||jsonb_build_object(field.key,0);
  ELSIF private AND field.key='tags' THEN
   result:=result||jsonb_build_object(field.key,'[]'::jsonb);
  ELSIF (private OR related_private) AND field.key IN ('detail','publication','preparation','payload','request_body','receipt_summary','cover_image','link','content_snapshot') THEN
   result:=result||jsonb_build_object(field.key,'null'::jsonb);
  ELSIF private AND field.key IN ('author_id','account_id','actor_id','avatar_url','avatar_asset_id','mobile','phone','masked_phone','username','school_name','declared_student_name','declared_student_number','submitted_ip','documents','history','detail','images','image_asset_ids','image_items','image_previews','cover','source_projection','author_avatar','author_avatar_url','author_avatar_version') THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN field.key IN ('images','image_asset_ids','image_items','image_previews','documents','history') THEN '[]'::jsonb ELSE 'null'::jsonb END);
  ELSIF private AND field.key='contact' THEN
   result:=result||jsonb_build_object(field.key,'');
  ELSIF private AND field.key IN ('nickname','display_name','author_nickname','author_name') THEN
   result:=result||jsonb_build_object(field.key,'账号已注销');
  ELSIF private AND field.key IN ('content','title','display_label','post_display_label','body','text','message','excerpt','summary','review_note','reason','resolution','result_reason') THEN
   result:=result||jsonb_build_object(field.key,'内容隐私处理中');
  ELSE
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(field.value,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools));
  END IF;
 END LOOP;
 IF NOT public_quote AND result->'reply_context'->>'account_state'='cancelled' THEN
  result:=jsonb_set(result,'{reply_context}','{"state":"unavailable"}'::jsonb);
 END IF;
 IF NOT public_root AND result->'root'->>'account_state'='cancelled' THEN
  result:=jsonb_set(result,'{root}','null'::jsonb);
 END IF;
 IF private THEN result:=result||jsonb_build_object('account_state','cancelled'); END IF;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION linjian_privacy_projection(document jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE subjects uuid[]; accounts_map jsonb; posts_map jsonb; comments_map jsonb; public_post_schools jsonb; public_comment_schools jsonb;
BEGIN
 WITH RECURSIVE nodes(value) AS (
  SELECT document
  UNION ALL
  SELECT child.value FROM nodes CROSS JOIN LATERAL (
   SELECT value FROM jsonb_each(CASE WHEN jsonb_typeof(nodes.value)='object' THEN nodes.value ELSE '{}'::jsonb END)
   UNION ALL
   SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(nodes.value)='array' THEN nodes.value ELSE '[]'::jsonb END)
  ) child
 )
 SELECT coalesce(array_agg(DISTINCT field.value::uuid),'{}'::uuid[]) INTO subjects
 FROM nodes CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(nodes.value)='object' THEN nodes.value ELSE '{}'::jsonb END) field
 WHERE field.key IN ('_privacy_subject_id','author_id','account_id','actor_id','id','post_id','object_id')
 AND field.value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
 SELECT
  coalesce((SELECT jsonb_object_agg(id::text,true) FROM accounts WHERE id=ANY(subjects || ARRAY(SELECT author_id FROM posts WHERE id=ANY(subjects) UNION SELECT author_id FROM comments WHERE id=ANY(subjects))) AND lifecycle_state<>'active'),'{}'::jsonb),
  coalesce(post_privacy.authors,'{}'::jsonb),
  coalesce(comment_privacy.authors,'{}'::jsonb),
  coalesce(post_privacy.public_schools,'{}'::jsonb),
  coalesce(comment_privacy.public_schools,'{}'::jsonb)
 INTO accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools
 FROM (
  SELECT jsonb_object_agg(p.id::text,p.author_id::text) AS authors,
   jsonb_object_agg(p.id::text,p.school_id::text) FILTER (WHERE linjian_post_public(p)) AS public_schools
  FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.id=ANY(subjects) AND a.lifecycle_state<>'active'
 ) post_privacy CROSS JOIN (
  SELECT jsonb_object_agg(c.id::text,c.author_id::text) FILTER (WHERE a.lifecycle_state<>'active') AS authors,
   jsonb_object_agg(c.id::text,c.school_id::text) FILTER (WHERE c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted AND linjian_post_public(p)) AS public_schools
  FROM comments c JOIN accounts a ON a.id=c.author_id JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
  WHERE c.id=ANY(subjects)
 ) comment_privacy;
 RETURN linjian_privacy_apply(document,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools);
END $$;

CREATE OR REPLACE FUNCTION linjian_comment_publicly_readable(c comments, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT c.deleted AND c.visibility='visible' AND EXISTS(
  SELECT 1 FROM posts p WHERE p.id=c.post_id AND p.school_id=c.school_id AND p.visibility<>'deleted'
   AND ((c.audit_status='approved' AND linjian_post_public(p)) OR (
    (p.author_id=viewer OR linjian_post_public(p)) AND (c.audit_status='approved' OR c.author_id=viewer)
    AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=c.author_id AND a.lifecycle_state='active')
    AND EXISTS(SELECT 1 FROM accounts owner WHERE owner.id=p.author_id AND owner.lifecycle_state='active')
   ))
 );
$$;
