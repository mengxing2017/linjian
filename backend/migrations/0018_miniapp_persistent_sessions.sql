CREATE TABLE miniapp_session_families (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES accounts(id),
    app_id text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_refreshed_at timestamptz NOT NULL DEFAULT now(),
    idle_expires_at timestamptz NOT NULL DEFAULT now() + interval '180 days',
    expires_at timestamptz NOT NULL DEFAULT now() + interval '365 days',
    revoked_at timestamptz,
    revoke_reason text,
    replacement_id uuid,
    CHECK (idle_expires_at <= expires_at),
    CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
    UNIQUE (id, account_id),
    FOREIGN KEY (replacement_id, account_id) REFERENCES miniapp_session_families(id, account_id)
);
CREATE INDEX miniapp_families_account ON miniapp_session_families(account_id) WHERE revoked_at IS NULL;
CREATE INDEX miniapp_families_expiry ON miniapp_session_families(expires_at);

CREATE TABLE miniapp_refresh_tokens (
    token_hash text PRIMARY KEY,
    family_id uuid NOT NULL REFERENCES miniapp_session_families(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    consumed_at timestamptz,
    request_key uuid,
    result bytea,
    result_expires_at timestamptz,
    CHECK ((consumed_at IS NULL) = (request_key IS NULL))
);
CREATE INDEX miniapp_refresh_family ON miniapp_refresh_tokens(family_id);
CREATE INDEX miniapp_refresh_results ON miniapp_refresh_tokens(result_expires_at) WHERE result IS NOT NULL;

ALTER TABLE sessions ADD COLUMN family_id uuid;
DELETE FROM sessions WHERE kind = 'miniapp';
DELETE FROM miniapp_onboarding_attempts;
ALTER TABLE sessions ADD CONSTRAINT sessions_family_account FOREIGN KEY (family_id, account_id) REFERENCES miniapp_session_families(id, account_id);
ALTER TABLE sessions ADD CONSTRAINT sessions_family_kind CHECK ((kind = 'miniapp' AND family_id IS NOT NULL) OR (kind = 'admin_browser' AND family_id IS NULL));
CREATE INDEX sessions_family ON sessions(family_id) WHERE family_id IS NOT NULL;

CREATE FUNCTION linjian_session_valid(s sessions) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT s.expires_at > now() AND CASE WHEN s.kind = 'admin_browser'
        THEN s.last_seen_at > now() - interval '30 minutes'
        ELSE EXISTS (
            SELECT 1 FROM miniapp_session_families f WHERE f.id = s.family_id
                AND f.account_id = s.account_id AND f.revoked_at IS NULL
                AND f.idle_expires_at > now() AND f.expires_at > now()
        ) END
$$;
