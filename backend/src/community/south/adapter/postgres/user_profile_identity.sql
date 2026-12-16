SELECT jsonb_build_object(
 'id',a.id,'school_id',s.id,'nickname',u.nickname,'school_name',s.name,'calculated_at',transaction_timestamp(),
 'verification_badges',linjian_verification_badges($2,$1),
 'preference_revision',CASE WHEN $2=$3 THEN coalesce(pref.revision,0) END,
 'write_allowed',EXISTS(SELECT 1 FROM miniapp_users vu WHERE vu.account_id=$3 AND linjian_miniapp_status(vu.status,vu.ban_expires_at,statement_timestamp())='normal'),
 'viewer',jsonb_build_object(
  'is_self',$2=$3,
  'following',EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=$3 AND target_id=$2),
  'followed_by',EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=$2 AND target_id=$3),
  'can_follow',a.account_kind='ordinary' AND $2<>$3 AND EXISTS(SELECT 1 FROM miniapp_users vu WHERE vu.account_id=$3 AND linjian_miniapp_status(vu.status,vu.ban_expires_at,statement_timestamp())='normal'),
  'can_view_likes',$2=$3 OR coalesce(pref.likes_visibility,'private')='public',
  'likes_visibility',coalesce(pref.likes_visibility,'private'))
)||linjian_community_user_avatar($1,$2)
FROM accounts a JOIN miniapp_users u ON u.account_id=a.id JOIN schools s ON s.id=$1
LEFT JOIN community_profile_preferences pref ON pref.school_id=s.id AND pref.account_id=a.id
WHERE a.id=$2 AND s.active AND linjian_community_user($1,$3)
AND EXISTS(SELECT 1 FROM sessions se WHERE se.account_id=$3 AND se.token_hash=$4 AND linjian_session_valid(se))
AND (
 (a.account_kind='ordinary' AND linjian_community_user($1,$2))
 OR (a.account_kind='simulated' AND a.bound_school_id=s.id AND a.active AND a.lifecycle_state='active'
  AND EXISTS(
   SELECT 1 FROM posts p
   WHERE p.school_id=s.id AND p.author_id=a.id AND p.created_via='seed'
   AND p.visibility<>'deleted' AND linjian_post_public(p)
   AND NOT linjian_post_disliked(p.school_id,p.id,$3)
  ))
)
