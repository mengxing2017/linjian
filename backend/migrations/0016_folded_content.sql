CREATE FUNCTION linjian_hidden_post(item posts) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',item.id,'school_id',item.school_id,'state','personally_hidden',
  'target_type','post','target_id',item.id,'author_id',item.author_id,
  'author_name',coalesce(u.nickname,a.display_name))
  ||linjian_author_avatar(item.author_id,item.school_id,'posts',item.id)
 FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id
 WHERE a.id=item.author_id AND a.lifecycle_state='active';
$$;

CREATE FUNCTION linjian_post_list_document(item posts, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN linjian_post_disliked(item.school_id,item.id,viewer) THEN linjian_hidden_post(item)
 ELSE linjian_public_post(item)||jsonb_build_object(
  'author_name',(SELECT coalesce(u.nickname,a.display_name) FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=item.author_id),
  'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=item.school_id AND post_id=item.id AND kind='like'),
  'collect_count',(SELECT count(*) FROM post_reactions WHERE school_id=item.school_id AND post_id=item.id AND kind='collect'),
  'comment_count',(SELECT count(*) FROM comments WHERE school_id=item.school_id AND post_id=item.id AND audit_status='approved' AND visibility='visible' AND NOT deleted)) END;
$$;

CREATE OR REPLACE FUNCTION linjian_profile_post_readable(item posts, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT item.visibility<>'deleted' AND (item.author_id=viewer OR linjian_post_public(item))
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=item.author_id AND a.lifecycle_state='active');
$$;

CREATE FUNCTION linjian_comment_list_readable(item comments, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT linjian_comment_publicly_readable(item,viewer)
 AND NOT linjian_post_disliked(item.school_id,item.post_id,viewer);
$$;

CREATE FUNCTION linjian_comment_list_document(item comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN linjian_comment_disliked(item.school_id,item.id,viewer) THEN
 jsonb_build_object('id',item.id,'school_id',item.school_id,'post_id',item.post_id,
  'parent_id',item.parent_id,'root_id',item.root_id,'state','personally_hidden',
  'target_type','comment','target_id',item.id,'author_id',item.author_id,
  'author_name',(SELECT coalesce(u.nickname,a.display_name) FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=item.author_id))
 ||linjian_author_avatar(item.author_id,item.school_id,'comments',item.id)
 ELSE linjian_comment_document(item,viewer) END;
$$;

CREATE OR REPLACE FUNCTION linjian_comment_thread(r comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',root.id,'school_id',root.school_id,'post_id',root.post_id,
  'root',CASE WHEN linjian_comment_list_readable(r,viewer) THEN linjian_comment_list_document(r,viewer) ELSE NULL END,
  'root_state',CASE WHEN NOT linjian_comment_list_readable(r,viewer) THEN 'unavailable' WHEN linjian_comment_disliked(root.school_id,root.id,viewer) THEN 'personally_hidden' ELSE 'available' END,
  'reply_count',(SELECT count(*) FROM comments item WHERE item.root_id=root.id AND item.id<>root.id AND item.school_id=root.school_id AND item.post_id=root.post_id AND item.audit_status='approved' AND linjian_comment_list_readable(item,viewer)),
  'has_more_replies',EXISTS(SELECT 1 FROM comments item WHERE item.root_id=root.id AND item.id<>root.id AND item.school_id=root.school_id AND item.post_id=root.post_id AND linjian_comment_list_readable(item,viewer) OFFSET 2 LIMIT 1),
  'replies',coalesce((SELECT jsonb_agg(doc ORDER BY created_at,id) FROM (
   SELECT linjian_comment_list_document(item,viewer) AS doc,item.created_at,item.id FROM comments item
   WHERE item.root_id=root.id AND item.id<>root.id AND item.school_id=root.school_id AND item.post_id=root.post_id AND linjian_comment_list_readable(item,viewer)
   ORDER BY item.created_at,item.id LIMIT 2
  ) preview),'[]'::jsonb)) FROM (SELECT r.*) root;
$$;
