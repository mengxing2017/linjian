SELECT linjian_post_list_document(p,$3)||jsonb_build_object('admin_author_only',p.admin_author_only)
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
