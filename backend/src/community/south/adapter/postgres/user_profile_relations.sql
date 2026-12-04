SELECT jsonb_build_object('id',a.id,'school_id',$1::uuid,'nickname',u.nickname,
 'following',EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=$3 AND target_id=a.id),
 'followed_by',EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=a.id AND target_id=$3),
 'can_follow',a.id<>$3 AND $8)||linjian_community_user_avatar($1,a.id)
FROM follows f JOIN accounts a ON a.id=CASE WHEN $4 THEN f.follower_id ELSE f.target_id END
JOIN miniapp_users u ON u.account_id=a.id
WHERE f.school_id=$1 AND (CASE WHEN $4 THEN f.target_id ELSE f.follower_id END)=$2
AND linjian_community_user($1,a.id) AND strpos(lower(u.nickname),lower($7))>0
ORDER BY a.id LIMIT $5 OFFSET $6
