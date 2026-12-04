SELECT CASE WHEN linjian_post_disliked(p.school_id,p.id,$3) THEN linjian_hidden_post(p) ELSE linjian_public_post(p)||jsonb_build_object(
 'author_name',coalesce(u.nickname,a.display_name),
 'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND kind='like'),
 'comment_count',(SELECT count(*) FROM comments WHERE school_id=p.school_id AND post_id=p.id AND audit_status='approved' AND visibility='visible' AND NOT deleted),
 'liked',EXISTS(SELECT 1 FROM post_reactions WHERE school_id=p.school_id AND post_id=p.id AND account_id=$3 AND kind='like'),
 'can_interact',$7 AND linjian_post_public(p),'can_share',$7 AND linjian_post_public(p),
 'phone_verification_required',NOT EXISTS(SELECT 1 FROM miniapp_phone_bindings WHERE account_id=$3 AND status='verified')
) END
FROM posts p JOIN accounts a ON a.id=p.author_id LEFT JOIN miniapp_users u ON u.account_id=a.id
WHERE p.school_id=$1 AND linjian_profile_post_readable(p,$3)
AND ((NOT $4 AND p.author_id=$2) OR ($4 AND EXISTS(SELECT 1 FROM post_reactions r WHERE r.school_id=$1 AND r.post_id=p.id AND r.account_id=$2 AND r.kind='like')))
ORDER BY p.display_published_at DESC,p.id DESC LIMIT $5 OFFSET $6
