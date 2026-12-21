SELECT CASE WHEN linjian_post_disliked(p.school_id,p.id,$3) THEN linjian_hidden_post(p)
ELSE jsonb_build_object(
 'id',p.id,'school_id',p.school_id,'author_id',p.author_id,'title',p.title,
 '_summary_content',p.content,'tags',p.tags,'audit_status',p.audit_status,
 'visibility',p.visibility,'audience',p.audience,'admin_author_only',p.admin_author_only,'browse',p.browse,'is_top',p.is_top,
 'revision',p.revision,'display_published_at',p.display_published_at,
 'author_name',CASE WHEN $3 IS NOT NULL THEN (SELECT coalesce(u.nickname,a.display_name) FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=p.author_id) END,
 'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND kind='like'),
 'collect_count',(SELECT count(*) FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND kind='collect'),
 'comment_count',(SELECT count(*) FROM comments WHERE school_id=p.school_id AND post_id=p.id AND audit_status='approved' AND visibility='visible' AND NOT deleted),
 'image_previews',linjian_post_image_items(p.id),
 'image_count',(SELECT count(*) FROM post_images WHERE post_id=p.id),
 'cover',(SELECT '/api/v1/schools/'||i.school_id||'/media/'||i.asset_id FROM post_images i WHERE i.post_id=p.id ORDER BY i.position LIMIT 1)
) || CASE WHEN $3 IS NULL THEN '{}'::jsonb ELSE linjian_author_avatar(p.author_id,p.school_id,'posts',p.id) END END
FROM (
 SELECT p.*
 FROM posts p JOIN accounts a ON a.id=p.author_id
 WHERE p.school_id=$1 AND p.visibility<>'deleted'
 AND (NOT linjian_post_disliked(p.school_id,p.id,$3) OR (linjian_post_public(p) AND a.lifecycle_state='active'))
 AND (($5 AND p.author_id=$3) OR (NOT $5 AND linjian_post_public(p)))
 AND ($2::boolean IS NOT NULL) AND ($4::text IS NULL OR p.audit_status=$4)
 AND (NOT $5 OR p.author_id=$3)
 AND ($6='%%' OR ((a.lifecycle_state='active' OR linjian_post_public(p)) AND (p.title ILIKE $6 ESCAPE '!' OR p.content ILIKE $6 ESCAPE '!')))
 AND ($10::text IS NULL OR $10='' OR (a.lifecycle_state='active' AND p.tags ? $10))
 AND ($9::text IS NULL OR ($9='collect' AND EXISTS(SELECT 1 FROM post_reactions r WHERE r.post_id=p.id AND r.account_id=$3 AND r.kind='collect'))
  OR ($9='following' AND EXISTS(SELECT 1 FROM follows f WHERE f.school_id=p.school_id AND f.follower_id=$3 AND f.target_id=p.author_id)))
 ORDER BY p.is_top DESC,p.sort_order DESC,p.display_published_at DESC,p.id LIMIT $7 OFFSET $8
) p
ORDER BY p.is_top DESC,p.sort_order DESC,p.display_published_at DESC,p.id
