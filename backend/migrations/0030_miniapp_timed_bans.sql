ALTER TABLE miniapp_users
    ADD COLUMN ban_id uuid,
    ADD COLUMN ban_expires_at timestamptz,
    ADD CONSTRAINT miniapp_users_timed_ban_check CHECK (
        (ban_id IS NULL AND ban_expires_at IS NULL)
        OR (status = 'banned' AND ban_id IS NOT NULL AND ban_expires_at IS NOT NULL)
    );

ALTER TABLE miniapp_registration_blocks
    ADD COLUMN ban_id uuid UNIQUE,
    ADD COLUMN expires_at timestamptz,
    DROP CONSTRAINT miniapp_registration_blocks_origin_check,
    ADD CONSTRAINT miniapp_registration_blocks_origin_check CHECK (
        (origin IN ('account_ban', 'platform') AND ban_id IS NULL AND expires_at IS NULL)
        OR (origin = 'timed_account_ban' AND ban_id IS NOT NULL AND expires_at IS NOT NULL)
    );

CREATE FUNCTION linjian_miniapp_status(raw_status text, expires_at timestamptz, checked_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE WHEN expires_at <= checked_at THEN 'normal' ELSE raw_status END
$$;

CREATE FUNCTION linjian_registration_block_status(raw_status text, expires_at timestamptz, checked_at timestamptz)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT CASE WHEN raw_status = 'active' AND expires_at <= checked_at THEN 'expired' ELSE raw_status END
$$;

CREATE OR REPLACE FUNCTION linjian_dm_visible(conversation dm_conversations, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS(SELECT 1 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id
        WHERE a.id=viewer AND a.active AND a.lifecycle_state='active'
          AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal')
    AND EXISTS(SELECT 1 FROM dm_participants p WHERE p.conversation_id=conversation.id AND p.principal_id=viewer)
    AND CASE WHEN conversation.kind='official' THEN conversation.low_account_id=viewer
        ELSE EXISTS(SELECT 1 FROM accounts a JOIN accounts b ON b.id=conversation.high_account_id
            JOIN miniapp_users ua ON ua.account_id=a.id JOIN miniapp_users ub ON ub.account_id=b.id
            JOIN dm_account_state ea ON ea.account_id=a.id JOIN dm_account_state eb ON eb.account_id=b.id
            JOIN schools s ON s.id=conversation.school_id AND s.active
            JOIN school_memberships ma ON ma.account_id=a.id AND ma.school_id=s.id AND ma.role<>'revoked'
            JOIN school_memberships mb ON mb.account_id=b.id AND mb.school_id=s.id AND mb.role<>'revoked'
            WHERE a.id=conversation.low_account_id AND a.lifecycle_state='active' AND b.lifecycle_state='active'
                AND a.bound_school_id=s.id AND b.bound_school_id=s.id AND ea.school_epoch=conversation.low_epoch AND eb.school_epoch=conversation.high_epoch)
        END
$$;
