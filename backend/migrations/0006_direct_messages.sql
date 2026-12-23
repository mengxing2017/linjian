CREATE TABLE dm_conversations (
    id uuid NOT NULL,
    kind text NOT NULL,
    school_id uuid,
    low_account_id uuid NOT NULL,
    high_account_id uuid,
    low_epoch bigint,
    high_epoch bigint,
    official_identity_id uuid,
    created_by uuid NOT NULL,
    contact_reason text,
    internal_basis text,
    last_seq bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dm_conversations_check CHECK ((((kind = 'peer'::text) AND (school_id IS NOT NULL) AND (high_account_id IS NOT NULL) AND (low_account_id < high_account_id) AND (low_epoch IS NOT NULL) AND (high_epoch IS NOT NULL) AND (official_identity_id IS NULL) AND (contact_reason IS NULL) AND (internal_basis IS NULL)) OR ((kind = 'official'::text) AND (school_id IS NULL) AND (high_account_id IS NULL) AND (low_epoch IS NULL) AND (high_epoch IS NULL) AND (official_identity_id IS NOT NULL) AND (contact_reason IS NOT NULL) AND (internal_basis IS NOT NULL)))),
    CONSTRAINT dm_conversations_kind_check CHECK ((kind = ANY (ARRAY['peer'::text, 'official'::text]))),
    CONSTRAINT dm_conversations_last_seq_check CHECK ((last_seq >= 0))
);

CREATE TABLE dm_account_state (
    account_id uuid NOT NULL,
    school_epoch bigint DEFAULT 1 NOT NULL,
    CONSTRAINT dm_account_state_school_epoch_check CHECK ((school_epoch > 0))
);

CREATE TABLE dm_blocks (
    school_id uuid NOT NULL,
    blocker_id uuid NOT NULL,
    blocked_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dm_blocks_check CHECK ((blocker_id <> blocked_id))
);

CREATE TABLE dm_messages (
    id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    seq bigint NOT NULL,
    sender_principal_id uuid NOT NULL,
    operator_account_id uuid,
    client_message_id uuid NOT NULL,
    text text,
    text_digest text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dm_messages_seq_check CHECK ((seq > 0)),
    CONSTRAINT dm_messages_text_check CHECK (((text IS NULL) OR (((char_length(text) >= 1) AND (char_length(text) <= 1000)) AND (octet_length(text) <= 8192) AND (text = btrim(text, E' \t\n\r'))))),
    CONSTRAINT dm_messages_text_digest_check CHECK ((text_digest ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE dm_moderators (
    account_id uuid NOT NULL
);

CREATE TABLE dm_official_agents (
    admin_account_id uuid NOT NULL,
    can_contact boolean DEFAULT false NOT NULL,
    can_review boolean DEFAULT false NOT NULL
);

CREATE TABLE dm_official_identities (
    id uuid NOT NULL,
    enabled boolean DEFAULT true NOT NULL
);

CREATE TABLE dm_participants (
    conversation_id uuid NOT NULL,
    principal_id uuid NOT NULL,
    last_read_seq bigint DEFAULT 0 NOT NULL,
    muted boolean DEFAULT false NOT NULL,
    CONSTRAINT dm_participants_last_read_seq_check CHECK ((last_read_seq >= 0))
);

CREATE TABLE dm_peer_guards (
    school_id uuid NOT NULL,
    low_account_id uuid NOT NULL,
    high_account_id uuid NOT NULL,
    CONSTRAINT dm_peer_guards_check CHECK ((low_account_id < high_account_id))
);

CREATE TABLE dm_reports (
    id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    reason text NOT NULL,
    evidence jsonb NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    resolution text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT dm_reports_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT dm_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);

CREATE TABLE dm_settings (
    singleton boolean DEFAULT true NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    changed_by uuid,
    history_cutoff timestamp with time zone DEFAULT now() NOT NULL,
    include_prior_history boolean DEFAULT false NOT NULL,
    CONSTRAINT dm_settings_revision_check CHECK ((revision >= 0)),
    CONSTRAINT dm_settings_singleton_check CHECK (singleton)
);

ALTER TABLE ONLY dm_account_state
    ADD CONSTRAINT dm_account_state_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY dm_blocks
    ADD CONSTRAINT dm_blocks_pkey PRIMARY KEY (school_id, blocker_id, blocked_id);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_official_identity_id_low_account_id_key UNIQUE (official_identity_id, low_account_id);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_school_id_low_account_id_high_account_id_l_key UNIQUE (school_id, low_account_id, high_account_id, low_epoch, high_epoch);

ALTER TABLE ONLY dm_messages
    ADD CONSTRAINT dm_messages_conversation_id_sender_principal_id_client_mess_key UNIQUE (conversation_id, sender_principal_id, client_message_id);

ALTER TABLE ONLY dm_messages
    ADD CONSTRAINT dm_messages_conversation_id_seq_key UNIQUE (conversation_id, seq);

ALTER TABLE ONLY dm_messages
    ADD CONSTRAINT dm_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY dm_moderators
    ADD CONSTRAINT dm_moderators_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY dm_official_agents
    ADD CONSTRAINT dm_official_agents_pkey PRIMARY KEY (admin_account_id);

ALTER TABLE ONLY dm_official_identities
    ADD CONSTRAINT dm_official_identities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY dm_participants
    ADD CONSTRAINT dm_participants_pkey PRIMARY KEY (conversation_id, principal_id);

ALTER TABLE ONLY dm_peer_guards
    ADD CONSTRAINT dm_peer_guards_pkey PRIMARY KEY (school_id, low_account_id, high_account_id);

ALTER TABLE ONLY dm_reports
    ADD CONSTRAINT dm_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY dm_reports
    ADD CONSTRAINT dm_reports_reporter_id_message_id_key UNIQUE (reporter_id, message_id);

ALTER TABLE ONLY dm_settings
    ADD CONSTRAINT dm_settings_pkey PRIMARY KEY (singleton);

CREATE INDEX dm_conversation_recent ON dm_conversations USING btree (updated_at DESC, id DESC);

CREATE INDEX dm_moderation_activity ON dm_conversations USING btree (updated_at DESC, id DESC);

CREATE INDEX dm_moderation_school_activity ON dm_conversations USING btree (school_id, updated_at DESC, id DESC) WHERE (kind = 'peer'::text);

CREATE INDEX dm_operator_rate ON dm_messages USING btree (operator_account_id, created_at DESC) WHERE (operator_account_id IS NOT NULL);

CREATE INDEX dm_sender_rate ON dm_messages USING btree (sender_principal_id, created_at DESC);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_official_identity_id_fkey FOREIGN KEY (official_identity_id) REFERENCES dm_official_identities(id);

ALTER TABLE ONLY dm_messages
    ADD CONSTRAINT dm_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES dm_conversations(id) ON DELETE CASCADE;

ALTER TABLE ONLY dm_messages
    ADD CONSTRAINT dm_messages_conversation_id_sender_principal_id_fkey FOREIGN KEY (conversation_id, sender_principal_id) REFERENCES dm_participants(conversation_id, principal_id);

ALTER TABLE ONLY dm_participants
    ADD CONSTRAINT dm_participants_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES dm_conversations(id) ON DELETE CASCADE;
