SELECT CASE WHEN linjian_comment_disliked(c.school_id,c.id,$3) THEN linjian_comment_list_document(c,$3) ELSE jsonb_build_object(
 'id',c.id,'school_id',c.school_id,'post_id',c.post_id,'author_id',c.author_id,
 'author_name',u.nickname,'content',c.content,'created_at',c.created_at,'audit_status',c.audit_status,
 'parent_id',c.parent_id,'can_open_post',true,
 'post',jsonb_build_object('id',p.id,'title',p.title,'excerpt',p.content)
)||CASE WHEN c.author_id=$3 AND $6 THEN jsonb_build_object('revision',c.revision) ELSE '{}'::jsonb END
 ||linjian_author_avatar(c.author_id,c.school_id,'comments',c.id) END
FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
JOIN miniapp_users u ON u.account_id=c.author_id
WHERE c.school_id=$1 AND c.author_id=$2 AND linjian_profile_post_readable(p,$3) AND linjian_comment_list_readable(c,$3)
ORDER BY c.created_at DESC,c.id DESC LIMIT $4 OFFSET $5
