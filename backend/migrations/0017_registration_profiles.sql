ALTER TABLE miniapp_users ADD COLUMN default_avatar_key text
    CHECK (default_avatar_key ~ '^student-v1-(0[1-9]|[12][0-9]|30)$');
ALTER TABLE miniapp_onboarding_attempts ADD COLUMN default_avatar_key text
    CHECK (default_avatar_key ~ '^student-v1-(0[1-9]|[12][0-9]|30)$');
ALTER TABLE miniapp_onboarding_attempts ADD COLUMN completion_profile_hash text;

-- Retain reservations after file GC so failed uploads still count towards the quota.
CREATE TABLE miniapp_onboarding_avatar_uploads (
    account_id uuid NOT NULL REFERENCES accounts(id),
    attempt_hash text NOT NULL,
    request_key uuid NOT NULL,
    asset_id uuid UNIQUE REFERENCES file_assets(id) ON DELETE SET NULL,
    input_sha256 text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    decode_attempts smallint NOT NULL DEFAULT 0 CHECK (decode_attempts BETWEEN 0 AND 10),
    lease_token uuid,
    lease_expires_at timestamptz,
    PRIMARY KEY (account_id, request_key)
);
CREATE INDEX miniapp_onboarding_avatar_uploads_quota
    ON miniapp_onboarding_avatar_uploads(account_id, created_at);
