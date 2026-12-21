CREATE OR REPLACE FUNCTION linjian_privacy_apply(document jsonb, accounts_map jsonb, posts_map jsonb, comments_map jsonb, public_post_schools jsonb, public_comment_schools jsonb, post_attributes boolean DEFAULT false, comment_attributes boolean DEFAULT false) RETURNS jsonb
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
 IF private AND document->>'type'='hot-posts'
  AND public_post_schools->>(document->>'id')=document->'attributes'->>'school_id'
  AND jsonb_typeof(document->'attributes'->'display_label')='string' THEN
  result:=jsonb_set(result,'{attributes,display_label}',document->'attributes'->'display_label');
 END IF;
 RETURN result;
END $$;
