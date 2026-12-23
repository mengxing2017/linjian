DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_class
        WHERE relnamespace = current_schema()::regnamespace
          AND relkind IN ('r', 'p', 'v', 'm', 'f', 'S') AND relname <> '_sqlx_migrations'
    ) OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = current_schema()::regnamespace) THEN
        RAISE EXCEPTION 'Linjian baseline requires an empty schema; do not reset the migration ledger';
    END IF;
END $$;

CREATE TABLE sessions (
    token_hash text NOT NULL,
    account_id uuid NOT NULL,
    csrf text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text NOT NULL,
    login_origin text,
    family_id uuid,
    CONSTRAINT sessions_client_origin CHECK ((((kind = 'admin_browser'::text) AND (login_origin IS NOT NULL) AND (length(login_origin) > 0)) OR ((kind = 'miniapp'::text) AND (login_origin IS NULL)))),
    CONSTRAINT sessions_family_kind CHECK ((((kind = 'miniapp'::text) AND (family_id IS NOT NULL)) OR ((kind = 'admin_browser'::text) AND (family_id IS NULL)))),
    CONSTRAINT sessions_kind_check CHECK ((kind = ANY (ARRAY['admin_browser'::text, 'miniapp'::text])))
);

CREATE TABLE account_cancellation_challenges (
    token_hash text NOT NULL,
    account_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:05:00'::interval) NOT NULL,
    consumed_at timestamp with time zone,
    receipt_expires_at timestamp with time zone DEFAULT (now() + '24:00:00'::interval) NOT NULL
);

CREATE TABLE account_cancellation_jobs (
    request_id uuid NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_retry_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error_code text,
    completed_at timestamp with time zone
);

CREATE TABLE account_cancellation_requests (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    request_key uuid NOT NULL,
    notice_version text NOT NULL,
    phase text DEFAULT 'processing'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT account_cancellation_requests_phase_check CHECK ((phase = ANY (ARRAY['processing'::text, 'manual_review'::text, 'completed'::text])))
);

CREATE TABLE accounts (
    id uuid NOT NULL,
    username text NOT NULL,
    password_hash text,
    display_name text NOT NULL,
    platform_admin boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    bound_school_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    avatar_url text DEFAULT ''::text NOT NULL,
    account_kind text DEFAULT 'ordinary'::text NOT NULL,
    lifecycle_state text DEFAULT 'active'::text NOT NULL,
    closing_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    CONSTRAINT accounts_account_kind_check CHECK ((account_kind = ANY (ARRAY['ordinary'::text, 'simulated'::text]))),
    CONSTRAINT accounts_lifecycle_state_check CHECK ((lifecycle_state = ANY (ARRAY['active'::text, 'closing'::text, 'cancelled'::text]))),
    CONSTRAINT simulated_credentials CHECK (((account_kind <> 'simulated'::text) OR ((bound_school_id IS NOT NULL) AND (password_hash IS NULL) AND (NOT platform_admin))))
);

CREATE TABLE application_metadata (
    singleton boolean DEFAULT true NOT NULL,
    application text DEFAULT 'linjian'::text NOT NULL,
    schema_generation integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT application_metadata_application_check CHECK ((application = 'linjian'::text)),
    CONSTRAINT application_metadata_schema_generation_check CHECK ((schema_generation > 0)),
    CONSTRAINT application_metadata_singleton_check CHECK (singleton)
);

CREATE TABLE audit_events (
    id uuid NOT NULL,
    school_id uuid,
    actor_id uuid,
    action text NOT NULL,
    object_id uuid,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id text
);

CREATE TABLE login_attempts (
    username text NOT NULL,
    failures integer NOT NULL,
    reset_at timestamp with time zone NOT NULL
);

ALTER TABLE ONLY account_cancellation_challenges
    ADD CONSTRAINT account_cancellation_challenges_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY account_cancellation_jobs
    ADD CONSTRAINT account_cancellation_jobs_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY account_cancellation_requests
    ADD CONSTRAINT account_cancellation_requests_account_id_key UNIQUE (account_id);

ALTER TABLE ONLY account_cancellation_requests
    ADD CONSTRAINT account_cancellation_requests_account_id_request_key_key UNIQUE (account_id, request_key);

ALTER TABLE ONLY account_cancellation_requests
    ADD CONSTRAINT account_cancellation_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY accounts
    ADD CONSTRAINT accounts_username_key UNIQUE (username);

ALTER TABLE ONLY application_metadata
    ADD CONSTRAINT application_metadata_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY audit_events
    ADD CONSTRAINT audit_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY login_attempts
    ADD CONSTRAINT login_attempts_pkey PRIMARY KEY (username);

ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (token_hash);

CREATE INDEX accounts_bound_school ON accounts USING btree (bound_school_id, id);

CREATE INDEX accounts_lifecycle ON accounts USING btree (lifecycle_state, id) WHERE (lifecycle_state <> 'active'::text);

CREATE INDEX audit_scope ON audit_events USING btree (school_id, created_at DESC);

CREATE INDEX sessions_expiry ON sessions USING btree (expires_at);

CREATE INDEX sessions_family ON sessions USING btree (family_id) WHERE (family_id IS NOT NULL);

CREATE INDEX site_audit_history ON audit_events USING btree (action, object_id, created_at DESC);

ALTER TABLE ONLY account_cancellation_challenges
    ADD CONSTRAINT account_cancellation_challenges_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY account_cancellation_jobs
    ADD CONSTRAINT account_cancellation_jobs_request_id_fkey FOREIGN KEY (request_id) REFERENCES account_cancellation_requests(id);

ALTER TABLE ONLY account_cancellation_requests
    ADD CONSTRAINT account_cancellation_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY audit_events
    ADD CONSTRAINT audit_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;
