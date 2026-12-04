-- Community identity images inherit the content and school read boundary.
CREATE FUNCTION linjian_author_avatar(author uuid, school uuid, kind text, target uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
 SELECT coalesce((SELECT jsonb_build_object(
  'author_avatar_url',CASE WHEN u.avatar_asset_id IS NOT NULL THEN '/api/v1/schools/'||school||'/'||kind||'/'||target||'/author-avatar?v='||u.avatar_asset_id
   WHEN u.default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/'||u.default_avatar_key ELSE NULL END,
  'author_avatar_version',coalesce(u.avatar_asset_id::text,u.default_avatar_key))
 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id
 WHERE a.id=author AND a.lifecycle_state='active' AND a.active AND u.status='normal'),
 jsonb_build_object('author_avatar_url',NULL,'author_avatar_version',NULL));
$$;
CREATE OR REPLACE FUNCTION linjian_public_post(item posts) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object('id',item.id,'school_id',item.school_id,'author_id',item.author_id,'title',item.title,'content',item.content,'images',linjian_post_image_urls(item.id),'image_items',linjian_post_image_items(item.id),'image_asset_ids',linjian_post_image_ids(item.id),'tags',item.tags,'audit_status',item.audit_status,'visibility',item.visibility,'browse',item.browse,'is_top',item.is_top,'revision',item.revision,'display_published_at',item.display_published_at)||linjian_author_avatar(item.author_id,item.school_id,'posts',item.id)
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
    AND a.lifecycle_state='active' AND p.audit_status='approved' AND p.visibility='visible'
  ),jsonb_build_object('state','unavailable')) END
 )||linjian_author_avatar(c.author_id,c.school_id,'comments',c.id);
$$;
CREATE OR REPLACE FUNCTION linjian_comment_document(c comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT linjian_comment_document(c) || jsonb_build_object(
  'reply_context',CASE WHEN c.parent_id IS NULL THEN NULL
   WHEN EXISTS(SELECT 1 FROM comments parent WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id AND parent.audit_status='approved' AND linjian_comment_publicly_readable(parent,viewer))
    AND linjian_comment_disliked(c.school_id,c.parent_id,viewer)
   THEN jsonb_build_object('state','personally_hidden','id',c.parent_id)
   ELSE linjian_comment_document(c)->'reply_context' END)||linjian_author_avatar(c.author_id,c.school_id,'comments',c.id);
$$;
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
  ELSIF private AND field.key IN ('author_id','account_id','actor_id','avatar_url','avatar_asset_id','mobile','phone','masked_phone','username','school_name','declared_student_name','declared_student_number','submitted_ip','documents','history','detail','images','image_asset_ids','image_items','image_previews','cover','source_projection','author_avatar','author_avatar_url','author_avatar_version') THEN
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
