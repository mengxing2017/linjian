CROSS JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object(
        'principal_id', participant.id,
        'kind', CASE WHEN participant.official THEN 'official' ELSE 'account' END,
        'nickname', CASE
            WHEN participant.official THEN '邻间管理号'
            WHEN account.lifecycle_state <> 'active' THEN '已注销用户'
            ELSE coalesce(profile.nickname, '未知用户')
        END,
        'avatar_url', CASE WHEN account.lifecycle_state = 'active' THEN
            CASE
                WHEN profile.avatar_asset_id IS NOT NULL THEN '/api/v1/miniapp/avatar-assets/' || profile.avatar_asset_id
                WHEN profile.default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/' || profile.default_avatar_key
            END
        END
    ) ORDER BY participant.position) AS participants
    FROM (VALUES
        (1, c.low_account_id, false),
        (2, coalesce(c.high_account_id, c.official_identity_id), c.kind = 'official')
    ) AS participant(position, id, official)
    LEFT JOIN accounts account ON NOT participant.official AND account.id = participant.id
    LEFT JOIN miniapp_users profile ON profile.account_id = account.id AND account.lifecycle_state = 'active'
) identity
