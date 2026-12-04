-- Private reading preferences never mutate content or enqueue source events.
ALTER TABLE comments ADD CONSTRAINT comments_school_id_id_key UNIQUE (school_id,id);
CREATE TABLE post_content_preferences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 school_id uuid NOT NULL REFERENCES schools(id),
 account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 post_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(school_id,account_id,post_id),
 FOREIGN KEY(school_id,post_id) REFERENCES posts(school_id,id) ON DELETE CASCADE
);
CREATE TABLE comment_content_preferences (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 school_id uuid NOT NULL REFERENCES schools(id),
 account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 comment_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(school_id,account_id,comment_id),
 FOREIGN KEY(school_id,comment_id) REFERENCES comments(school_id,id) ON DELETE CASCADE
);
CREATE INDEX post_preferences_page ON post_content_preferences(school_id,account_id,created_at DESC,id DESC);
CREATE INDEX comment_preferences_page ON comment_content_preferences(school_id,account_id,created_at DESC,id DESC);
CREATE FUNCTION linjian_post_disliked(school uuid, post uuid, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM post_content_preferences WHERE school_id=school AND post_id=post AND account_id=viewer);
$$;
CREATE FUNCTION linjian_comment_disliked(school uuid, comment uuid, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM comment_content_preferences WHERE school_id=school AND comment_id=comment AND account_id=viewer);
$$;
-- Keep moderation visibility separate from private reading visibility.
CREATE FUNCTION linjian_comment_publicly_readable(c comments, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT NOT c.deleted AND c.visibility='visible' AND (c.audit_status='approved' OR c.author_id=viewer)
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=c.author_id AND a.lifecycle_state='active');
$$;
CREATE OR REPLACE FUNCTION linjian_comment_readable(c comments, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT linjian_comment_publicly_readable(c,viewer)
 AND NOT linjian_comment_disliked(c.school_id,c.id,viewer)
 AND NOT linjian_post_disliked(c.school_id,c.post_id,viewer);
$$;
CREATE FUNCTION linjian_comment_document(c comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT linjian_comment_document(c) || jsonb_build_object(
  'author_avatar_url',(SELECT CASE WHEN a.lifecycle_state<>'active' THEN NULL WHEN u.avatar_asset_id IS NOT NULL THEN '/api/v1/miniapp/avatar-assets/'||u.avatar_asset_id WHEN u.default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/'||u.default_avatar_key ELSE NULL END FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=c.author_id),
  'reply_context',CASE WHEN c.parent_id IS NULL THEN NULL
   WHEN EXISTS(SELECT 1 FROM comments parent WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id AND parent.audit_status='approved' AND linjian_comment_publicly_readable(parent,viewer))
    AND linjian_comment_disliked(c.school_id,c.parent_id,viewer)
   THEN jsonb_build_object('state','personally_hidden','id',c.parent_id)
   ELSE linjian_comment_document(c)->'reply_context' END);
$$;
CREATE OR REPLACE FUNCTION linjian_comment_thread(r comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',r.id,'school_id',r.school_id,'post_id',r.post_id,
  'root',CASE WHEN linjian_comment_readable(r,viewer) THEN linjian_comment_document(r,viewer) ELSE NULL END,
  'root_state',CASE WHEN linjian_comment_readable(r,viewer) THEN 'available' WHEN linjian_comment_publicly_readable(r,viewer) AND linjian_comment_disliked(r.school_id,r.id,viewer) THEN 'personally_hidden' ELSE 'unavailable' END,
  'reply_count',(SELECT count(*) FROM comments c WHERE c.root_id=r.id AND c.id<>r.id AND c.school_id=r.school_id AND c.post_id=r.post_id AND c.audit_status='approved' AND linjian_comment_readable(c,viewer)),
  'has_more_replies',EXISTS(SELECT 1 FROM comments c WHERE c.root_id=r.id AND c.id<>r.id AND c.school_id=r.school_id AND c.post_id=r.post_id AND linjian_comment_readable(c,viewer) OFFSET 2 LIMIT 1),
  'replies',coalesce((SELECT jsonb_agg(doc ORDER BY created_at,id) FROM (
   SELECT linjian_comment_document(c,viewer) AS doc,c.created_at,c.id FROM comments c WHERE c.root_id=r.id AND c.id<>r.id AND c.school_id=r.school_id AND c.post_id=r.post_id AND linjian_comment_readable(c,viewer)
   ORDER BY c.created_at,c.id LIMIT 2
  ) preview),'[]'::jsonb));
$$;
