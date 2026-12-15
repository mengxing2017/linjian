SELECT jsonb_build_object(
    'id',a.id,'nickname',u.nickname,'school_id',a.bound_school_id,
    'avatar_url',CASE WHEN u.avatar_asset_id IS NOT NULL THEN '/api/v1/miniapp/avatar-assets/'||u.avatar_asset_id WHEN u.default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/'||u.default_avatar_key ELSE NULL END,
    'following',r.following,'followed_by',r.followed_by,'is_mutual',r.following AND r.followed_by,
    'blocked_by_me',r.blocked_by_me,
    'can_message',r.following AND r.followed_by AND NOT r.blocked AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal',
    'message_disabled_reason',CASE WHEN r.blocked OR linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())<>'normal' THEN 'messaging_unavailable' WHEN NOT(r.following AND r.followed_by) THEN 'mutual_follow_required' ELSE NULL END
)
FROM accounts a JOIN miniapp_users u ON u.account_id=a.id
JOIN schools s ON s.id=$1 AND s.active
JOIN school_memberships m ON m.school_id=s.id AND m.account_id=a.id AND m.role<>'revoked'
JOIN school_memberships mine ON mine.school_id=s.id AND mine.account_id=$2 AND mine.role<>'revoked'
CROSS JOIN LATERAL (SELECT
    EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=$2 AND target_id=a.id) AS following,
    EXISTS(SELECT 1 FROM follows WHERE school_id=$1 AND follower_id=a.id AND target_id=$2) AS followed_by,
    EXISTS(SELECT 1 FROM dm_blocks WHERE school_id=$1 AND ((blocker_id=$2 AND blocked_id=a.id) OR (blocker_id=a.id AND blocked_id=$2))) AS blocked,
    EXISTS(SELECT 1 FROM dm_blocks WHERE school_id=$1 AND blocker_id=$2 AND blocked_id=a.id) AS blocked_by_me
) r
WHERE a.id=$3 AND a.id<>$2 AND a.active AND a.account_kind='ordinary' AND a.lifecycle_state='active' AND a.bound_school_id=$1;
