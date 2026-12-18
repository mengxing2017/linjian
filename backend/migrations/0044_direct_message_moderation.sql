CREATE TABLE dm_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    enabled boolean NOT NULL DEFAULT true,
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
    changed_at timestamptz NOT NULL DEFAULT now(),
    changed_by uuid REFERENCES accounts(id),
    history_cutoff timestamptz NOT NULL DEFAULT now(),
    include_prior_history boolean NOT NULL DEFAULT false
);
INSERT INTO dm_settings DEFAULT VALUES;

CREATE TABLE dm_moderators (
    account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE
);

CREATE INDEX dm_moderation_activity ON dm_conversations(updated_at DESC, id DESC);
CREATE INDEX dm_moderation_school_activity ON dm_conversations(school_id, updated_at DESC, id DESC) WHERE kind='peer';

DO $migration$
DECLARE definitions jsonb;
BEGIN
    definitions := forum_permission_catalog() || '[{"id":"P68","key":"content.direct_message.read","name":"查阅私信正文","description":"按监管事由查阅本校普通私信正文","group":"内容治理","applicable_roles":["admin"],"default_by_role":{"admin":false,"operator":false},"requires":[],"high_risk":true}]'::jsonb;
    EXECUTE format('CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', definitions::text));
END
$migration$;
