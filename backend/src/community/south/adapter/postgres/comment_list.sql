SELECT linjian_comment_list_document(c,$3)||CASE WHEN linjian_comment_disliked(c.school_id,c.id,$3) THEN '{}'::jsonb
 ELSE jsonb_build_object('_post',jsonb_build_object('title',p.title,'content',p.content,'images',linjian_post_image_urls(p.id))) END
FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
JOIN accounts owner ON owner.id=p.author_id
WHERE c.school_id=$1 AND c.post_id=$2 AND p.visibility<>'deleted'
AND (p.author_id=$3 OR linjian_post_public(p)) AND owner.lifecycle_state='active'
AND linjian_comment_list_readable(c,$3)
AND ($4::text IS NULL OR $4='' OR c.audit_status=$4)
AND ($8::text IS NULL OR $8='' OR c.visibility=$8)
AND (c.content ILIKE $7 OR p.title ILIKE $7 OR p.content ILIKE $7)
ORDER BY c.created_at DESC,c.id DESC LIMIT $5 OFFSET $6
