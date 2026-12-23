CREATE TABLE miniapp_avatar_assets (
    id uuid NOT NULL,
    owner_id uuid NOT NULL,
    mime_type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE miniapp_identities (
    app_id text NOT NULL,
    openid text NOT NULL,
    account_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT miniapp_identities_app_id_check CHECK (((length(app_id) >= 1) AND (length(app_id) <= 128))),
    CONSTRAINT miniapp_identities_openid_check CHECK (((length(openid) >= 1) AND (length(openid) <= 256)))
);

CREATE TABLE miniapp_legal_acceptances (
    account_id uuid NOT NULL,
    kind text NOT NULL,
    revision bigint NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE miniapp_onboarding (
    account_id uuid NOT NULL,
    completed_at timestamp with time zone
);

CREATE TABLE miniapp_onboarding_attempts (
    default_avatar_key text,
    completion_profile_hash text,
    token_hash text NOT NULL,
    app_id text NOT NULL,
    openid text NOT NULL,
    account_id uuid,
    expires_at timestamp with time zone DEFAULT (now() + '00:10:00'::interval) NOT NULL,
    cancelled boolean DEFAULT false NOT NULL,
    completed boolean DEFAULT false NOT NULL,
    completion_key text,
    completion_school uuid,
    result bytea,
    result_expires_at timestamp with time zone,
    CONSTRAINT miniapp_onboarding_attempts_default_avatar_key_check CHECK ((default_avatar_key ~ '^student-v1-(0[1-9]|[12][0-9]|30)$'::text))
);

CREATE TABLE miniapp_onboarding_avatar_uploads (
    account_id uuid NOT NULL,
    attempt_hash text NOT NULL,
    request_key uuid NOT NULL,
    asset_id uuid,
    input_sha256 text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decode_attempts smallint DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    CONSTRAINT miniapp_onboarding_avatar_uploads_decode_attempts_check CHECK (((decode_attempts >= 0) AND (decode_attempts <= 10)))
);

CREATE TABLE miniapp_phone_binding_requests (
    account_id uuid NOT NULL,
    request_id uuid NOT NULL,
    fingerprint text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT miniapp_phone_binding_requests_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'completed'::text, 'failed'::text, 'uncertain'::text])))
);

CREATE TABLE miniapp_phone_bindings (
    account_id uuid NOT NULL,
    status text NOT NULL,
    phone_ciphertext bytea,
    key_version text,
    country_code text,
    phone_last4 text,
    app_id text,
    verified_at timestamp with time zone,
    notice_version text,
    revision bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT miniapp_phone_bindings_check CHECK (((status <> 'verified'::text) OR ((phone_ciphertext IS NOT NULL) AND (octet_length(phone_ciphertext) > 28) AND (key_version IS NOT NULL) AND (country_code IS NOT NULL) AND (country_code = '86'::text) AND (phone_last4 IS NOT NULL) AND (phone_last4 ~ '^[0-9]{4}$'::text) AND (app_id IS NOT NULL) AND (verified_at IS NOT NULL) AND (notice_version IS NOT NULL)))),
    CONSTRAINT miniapp_phone_bindings_check1 CHECK (((status <> 'revoked'::text) OR ((phone_ciphertext IS NULL) AND (key_version IS NULL) AND (country_code IS NULL) AND (phone_last4 IS NULL) AND (app_id IS NULL) AND (verified_at IS NULL) AND (notice_version IS NULL)))),
    CONSTRAINT miniapp_phone_bindings_revision_check CHECK ((revision > 0)),
    CONSTRAINT miniapp_phone_bindings_status_check CHECK ((status = ANY (ARRAY['verified'::text, 'revoked'::text])))
);

CREATE TABLE miniapp_refresh_tokens (
    token_hash text NOT NULL,
    family_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    consumed_at timestamp with time zone,
    request_key uuid,
    result bytea,
    result_expires_at timestamp with time zone,
    CONSTRAINT miniapp_refresh_tokens_check CHECK (((consumed_at IS NULL) = (request_key IS NULL)))
);

CREATE TABLE miniapp_registration_block_keys (
    block_id uuid NOT NULL,
    app_id text NOT NULL,
    key_version text NOT NULL,
    fingerprint text NOT NULL
);

CREATE TABLE miniapp_registration_blocks (
    id uuid NOT NULL,
    source_account_id uuid,
    origin text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    reason text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    revoke_reason text,
    revision bigint DEFAULT 1 NOT NULL,
    ban_id uuid,
    expires_at timestamp with time zone,
    CONSTRAINT miniapp_registration_blocks_check CHECK (((status = 'revoked'::text) = (revoked_at IS NOT NULL))),
    CONSTRAINT miniapp_registration_blocks_origin_check CHECK ((((origin = ANY (ARRAY['account_ban'::text, 'platform'::text])) AND (ban_id IS NULL) AND (expires_at IS NULL)) OR ((origin = 'timed_account_ban'::text) AND (ban_id IS NOT NULL) AND (expires_at IS NOT NULL)))),
    CONSTRAINT miniapp_registration_blocks_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])))
);

CREATE TABLE miniapp_registration_settings (
    id smallint NOT NULL,
    nickname_prefix text NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT miniapp_registration_settings_id_check CHECK ((id = 1)),
    CONSTRAINT miniapp_registration_settings_nickname_prefix_check CHECK (((nickname_prefix = btrim(nickname_prefix)) AND ((char_length(nickname_prefix) >= 1) AND (char_length(nickname_prefix) <= 91)))),
    CONSTRAINT miniapp_registration_settings_revision_check CHECK ((revision >= 0))
);

CREATE TABLE miniapp_school_change_documents (
    id uuid NOT NULL,
    owner_id uuid NOT NULL,
    request_id uuid,
    state text NOT NULL,
    purpose text DEFAULT 'school_change'::text NOT NULL,
    mime text NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 text NOT NULL,
    store_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    purge_after timestamp with time zone,
    deleted_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    retry_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT miniapp_school_change_documents_check CHECK (((request_id IS NULL) OR (expires_at IS NULL))),
    CONSTRAINT miniapp_school_change_documents_purpose_check CHECK ((purpose = 'school_change'::text)),
    CONSTRAINT miniapp_school_change_documents_size_bytes_check CHECK ((size_bytes > 0)),
    CONSTRAINT miniapp_school_change_documents_state_check CHECK ((state = ANY (ARRAY['uploading'::text, 'ready'::text, 'deleting'::text, 'deleted'::text])))
);

CREATE TABLE miniapp_school_change_events (
    id uuid NOT NULL,
    request_id uuid,
    document_id uuid,
    actor_id uuid,
    action text NOT NULL,
    reason_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    purge_after timestamp with time zone NOT NULL
);

CREATE TABLE miniapp_school_change_requests (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    from_school_id uuid NOT NULL,
    to_school_id uuid NOT NULL,
    declared_student_name text,
    declared_student_number text,
    reason text,
    status text DEFAULT 'pending'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    submission_key uuid NOT NULL,
    submission_digest text NOT NULL,
    consent_version text NOT NULL,
    consent_notice text NOT NULL,
    review_guidance text NOT NULL,
    consented_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    review_due_at timestamp with time zone NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    closed_at timestamp with time zone,
    result_reason_code text,
    result_reason text,
    document_retention_seconds bigint NOT NULL,
    personal_retention_seconds bigint NOT NULL,
    audit_retention_seconds bigint NOT NULL,
    personal_data_purged_at timestamp with time zone,
    student_relationship text,
    CONSTRAINT miniapp_school_change_requests_audit_retention_seconds_check CHECK ((audit_retention_seconds > 0)),
    CONSTRAINT miniapp_school_change_requests_check CHECK ((from_school_id <> to_school_id)),
    CONSTRAINT miniapp_school_change_requests_check1 CHECK (((status = 'pending'::text) = (closed_at IS NULL))),
    CONSTRAINT miniapp_school_change_requests_check3 CHECK (((reviewed_by IS NULL) = (reviewed_at IS NULL))),
    CONSTRAINT miniapp_school_change_requests_check4 CHECK (((reviewed_by IS NULL) OR (reviewed_by <> account_id))),
    CONSTRAINT miniapp_school_change_requests_document_retention_seconds_check CHECK ((document_retention_seconds > 0)),
    CONSTRAINT miniapp_school_change_requests_personal_retention_seconds_check CHECK ((personal_retention_seconds > 0)),
    CONSTRAINT miniapp_school_change_requests_revision_check CHECK ((revision > 0)),
    CONSTRAINT miniapp_school_change_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text, 'invalidated'::text]))),
    CONSTRAINT miniapp_school_change_requests_student_relationship_check CHECK ((student_relationship = ANY (ARRAY['enrolled'::text, 'new_student'::text]))),
    CONSTRAINT miniapp_school_change_review_outcome CHECK ((((status = ANY (ARRAY['approved'::text, 'rejected'::text])) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL) AND (result_reason_code IS DISTINCT FROM 'review_timeout'::text)) OR ((status = 'rejected'::text) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (NOT (result_reason_code IS DISTINCT FROM 'review_timeout'::text))) OR ((status <> ALL (ARRAY['approved'::text, 'rejected'::text])) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (result_reason_code IS DISTINCT FROM 'review_timeout'::text))))
);

CREATE TABLE miniapp_session_families (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    app_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_refreshed_at timestamp with time zone DEFAULT now() NOT NULL,
    idle_expires_at timestamp with time zone DEFAULT (now() + '180 days'::interval) NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '365 days'::interval) NOT NULL,
    revoked_at timestamp with time zone,
    revoke_reason text,
    replacement_id uuid,
    CONSTRAINT miniapp_session_families_check CHECK ((idle_expires_at <= expires_at)),
    CONSTRAINT miniapp_session_families_check1 CHECK (((revoked_at IS NULL) = (revoke_reason IS NULL)))
);

CREATE TABLE miniapp_users (
    default_avatar_key text,
    account_id uuid NOT NULL,
    nickname text NOT NULL,
    avatar_asset_id uuid,
    mobile text,
    mobile_source text,
    mobile_updated_at timestamp with time zone,
    status text DEFAULT 'normal'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    status_reason text,
    status_changed_at timestamp with time zone,
    status_changed_by uuid,
    ban_id uuid,
    ban_expires_at timestamp with time zone,
    CONSTRAINT miniapp_users_default_avatar_key_check CHECK ((default_avatar_key ~ '^student-v1-(0[1-9]|[12][0-9]|30)$'::text)),
    CONSTRAINT miniapp_users_mobile_check CHECK ((mobile ~ '^1[0-9]{10}$'::text)),
    CONSTRAINT miniapp_users_mobile_source_check CHECK ((mobile_source = ANY (ARRAY['user_declared'::text, 'admin_corrected'::text]))),
    CONSTRAINT miniapp_users_nickname_check CHECK (((length(btrim(nickname)) >= 1) AND (length(btrim(nickname)) <= 100))),
    CONSTRAINT miniapp_users_revision_check CHECK ((revision > 0)),
    CONSTRAINT miniapp_users_status_check CHECK ((status = ANY (ARRAY['normal'::text, 'banned'::text]))),
    CONSTRAINT miniapp_users_timed_ban_check CHECK ((((ban_id IS NULL) AND (ban_expires_at IS NULL)) OR ((status = 'banned'::text) AND (ban_id IS NOT NULL) AND (ban_expires_at IS NOT NULL))))
);

CREATE TABLE verification_applications (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    submitted_at timestamp with time zone NOT NULL,
    deadline timestamp with time zone NOT NULL,
    closed_at timestamp with time zone,
    reason text,
    decided_by uuid,
    business jsonb,
    number_cipher bytea,
    number_digest bytea,
    submission_digest bytea,
    CONSTRAINT verification_applications_kind_check CHECK ((kind = ANY (ARRAY['student'::text, 'merchant'::text]))),
    CONSTRAINT verification_applications_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))
);

CREATE TABLE verification_materials (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    application_id uuid,
    purpose text NOT NULL,
    store_id uuid NOT NULL,
    size_bytes bigint NOT NULL,
    hash text NOT NULL,
    ready boolean DEFAULT false NOT NULL,
    delete_at timestamp with time zone NOT NULL,
    CONSTRAINT verification_materials_purpose_check CHECK ((purpose = ANY (ARRAY['student'::text, 'license'::text, 'portrait'::text, 'emblem'::text])))
);

CREATE TABLE verification_qualifications (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    approved_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT verification_qualifications_kind_check CHECK ((kind = ANY (ARRAY['student'::text, 'merchant'::text])))
);

CREATE TABLE verification_audit (
    id bigint NOT NULL,
    application_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE verification_student_numbers (
    school_id uuid NOT NULL,
    digest bytea NOT NULL,
    account_id uuid NOT NULL,
    application_id uuid NOT NULL,
    ciphertext bytea NOT NULL
);

ALTER TABLE verification_audit ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME verification_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

ALTER TABLE ONLY miniapp_avatar_assets
    ADD CONSTRAINT miniapp_avatar_assets_owner_id_id_key UNIQUE (owner_id, id);

ALTER TABLE ONLY miniapp_avatar_assets
    ADD CONSTRAINT miniapp_avatar_assets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_identities
    ADD CONSTRAINT miniapp_identities_app_id_account_id_key UNIQUE (app_id, account_id);

ALTER TABLE ONLY miniapp_identities
    ADD CONSTRAINT miniapp_identities_pkey PRIMARY KEY (app_id, openid);

ALTER TABLE ONLY miniapp_legal_acceptances
    ADD CONSTRAINT miniapp_legal_acceptances_pkey PRIMARY KEY (account_id, kind, revision);

ALTER TABLE ONLY miniapp_onboarding_attempts
    ADD CONSTRAINT miniapp_onboarding_attempts_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY miniapp_onboarding_avatar_uploads
    ADD CONSTRAINT miniapp_onboarding_avatar_uploads_asset_id_key UNIQUE (asset_id);

ALTER TABLE ONLY miniapp_onboarding_avatar_uploads
    ADD CONSTRAINT miniapp_onboarding_avatar_uploads_pkey PRIMARY KEY (account_id, request_key);

ALTER TABLE ONLY miniapp_onboarding
    ADD CONSTRAINT miniapp_onboarding_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY miniapp_phone_binding_requests
    ADD CONSTRAINT miniapp_phone_binding_requests_pkey PRIMARY KEY (account_id, request_id);

ALTER TABLE ONLY miniapp_phone_bindings
    ADD CONSTRAINT miniapp_phone_bindings_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY miniapp_refresh_tokens
    ADD CONSTRAINT miniapp_refresh_tokens_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY miniapp_registration_block_keys
    ADD CONSTRAINT miniapp_registration_block_keys_pkey PRIMARY KEY (block_id, app_id, key_version);

ALTER TABLE ONLY miniapp_registration_blocks
    ADD CONSTRAINT miniapp_registration_blocks_ban_id_key UNIQUE (ban_id);

ALTER TABLE ONLY miniapp_registration_blocks
    ADD CONSTRAINT miniapp_registration_blocks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_registration_settings
    ADD CONSTRAINT miniapp_registration_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_school_change_documents
    ADD CONSTRAINT miniapp_school_change_documents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_school_change_events
    ADD CONSTRAINT miniapp_school_change_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_school_change_requests
    ADD CONSTRAINT miniapp_school_change_requests_account_id_id_key UNIQUE (account_id, id);

ALTER TABLE ONLY miniapp_school_change_requests
    ADD CONSTRAINT miniapp_school_change_requests_account_id_submission_key_key UNIQUE (account_id, submission_key);

ALTER TABLE ONLY miniapp_school_change_requests
    ADD CONSTRAINT miniapp_school_change_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_session_families
    ADD CONSTRAINT miniapp_session_families_id_account_id_key UNIQUE (id, account_id);

ALTER TABLE ONLY miniapp_session_families
    ADD CONSTRAINT miniapp_session_families_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_users
    ADD CONSTRAINT miniapp_users_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY verification_applications
    ADD CONSTRAINT verification_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY verification_audit
    ADD CONSTRAINT verification_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY verification_materials
    ADD CONSTRAINT verification_materials_pkey PRIMARY KEY (id);

ALTER TABLE ONLY verification_qualifications
    ADD CONSTRAINT verification_qualifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY verification_qualifications
    ADD CONSTRAINT verification_qualifications_school_id_account_id_kind_key UNIQUE (school_id, account_id, kind);

ALTER TABLE ONLY verification_student_numbers
    ADD CONSTRAINT verification_student_numbers_pkey PRIMARY KEY (school_id, digest);

ALTER TABLE ONLY verification_student_numbers
    ADD CONSTRAINT verification_student_numbers_school_id_account_id_key UNIQUE (school_id, account_id);

CREATE INDEX miniapp_families_account ON miniapp_session_families USING btree (account_id) WHERE (revoked_at IS NULL);

CREATE INDEX miniapp_families_expiry ON miniapp_session_families USING btree (expires_at);

CREATE INDEX miniapp_onboarding_avatar_uploads_quota ON miniapp_onboarding_avatar_uploads USING btree (account_id, created_at);

CREATE INDEX miniapp_onboarding_expiry ON miniapp_onboarding_attempts USING btree (expires_at);

CREATE INDEX miniapp_phone_binding_requests_created ON miniapp_phone_binding_requests USING btree (created_at);

CREATE INDEX miniapp_refresh_family ON miniapp_refresh_tokens USING btree (family_id);

CREATE INDEX miniapp_refresh_results ON miniapp_refresh_tokens USING btree (result_expires_at) WHERE (result IS NOT NULL);

CREATE INDEX miniapp_school_change_document_cleanup ON miniapp_school_change_documents USING btree (state, retry_at);

CREATE INDEX miniapp_school_change_document_owner ON miniapp_school_change_documents USING btree (owner_id, created_at DESC);

CREATE INDEX miniapp_school_change_document_request ON miniapp_school_change_documents USING btree (request_id);

CREATE INDEX miniapp_school_change_events_purge ON miniapp_school_change_events USING btree (purge_after);

CREATE INDEX miniapp_school_change_events_request ON miniapp_school_change_events USING btree (request_id, created_at, id);

CREATE UNIQUE INDEX miniapp_school_change_pending ON miniapp_school_change_requests USING btree (account_id) WHERE (status = 'pending'::text);

CREATE INDEX miniapp_school_change_queue ON miniapp_school_change_requests USING btree (status, submitted_at, id);

CREATE INDEX miniapp_school_change_recent ON miniapp_school_change_requests USING btree (account_id, submitted_at DESC, id DESC);

CREATE INDEX miniapp_school_change_review_deadline ON miniapp_school_change_requests USING btree (review_due_at, id) WHERE (status = 'pending'::text);

CREATE INDEX miniapp_users_created ON miniapp_users USING btree (created_at DESC, account_id DESC);

CREATE INDEX miniapp_users_nickname_lookup ON miniapp_users USING btree (nickname);

CREATE INDEX registration_block_lookup ON miniapp_registration_block_keys USING btree (app_id, key_version, fingerprint);

CREATE UNIQUE INDEX registration_block_platform_source ON miniapp_registration_blocks USING btree (source_account_id) WHERE ((status = 'active'::text) AND (origin = 'platform'::text));

CREATE UNIQUE INDEX registration_block_source ON miniapp_registration_blocks USING btree (source_account_id) WHERE ((status = 'active'::text) AND (origin = ANY (ARRAY['account_ban'::text])));

CREATE INDEX verification_deadlines ON verification_applications USING btree (deadline) WHERE (status = 'pending'::text);

CREATE INDEX verification_history ON verification_applications USING btree (account_id, school_id, submitted_at DESC);

CREATE INDEX verification_material_application ON verification_materials USING btree (application_id);

CREATE INDEX verification_material_cleanup ON verification_materials USING btree (delete_at);

CREATE INDEX verification_material_owner ON verification_materials USING btree (account_id) WHERE (application_id IS NULL);

CREATE UNIQUE INDEX verification_one_pending ON verification_applications USING btree (school_id, account_id, kind) WHERE (status = 'pending'::text);

ALTER TABLE ONLY miniapp_identities
    ADD CONSTRAINT miniapp_identities_account_id_fkey FOREIGN KEY (account_id) REFERENCES miniapp_users(account_id) DEFERRABLE;

ALTER TABLE ONLY miniapp_phone_binding_requests
    ADD CONSTRAINT miniapp_phone_binding_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES miniapp_users(account_id) ON DELETE CASCADE;

ALTER TABLE ONLY miniapp_phone_bindings
    ADD CONSTRAINT miniapp_phone_bindings_account_id_fkey FOREIGN KEY (account_id) REFERENCES miniapp_users(account_id) ON DELETE CASCADE;

ALTER TABLE ONLY miniapp_refresh_tokens
    ADD CONSTRAINT miniapp_refresh_tokens_family_id_fkey FOREIGN KEY (family_id) REFERENCES miniapp_session_families(id) ON DELETE CASCADE;

ALTER TABLE ONLY miniapp_registration_block_keys
    ADD CONSTRAINT miniapp_registration_block_keys_block_id_fkey FOREIGN KEY (block_id) REFERENCES miniapp_registration_blocks(id);

ALTER TABLE ONLY miniapp_school_change_documents
    ADD CONSTRAINT miniapp_school_change_documents_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES miniapp_users(account_id);

ALTER TABLE ONLY miniapp_school_change_documents
    ADD CONSTRAINT miniapp_school_change_documents_owner_id_request_id_fkey FOREIGN KEY (owner_id, request_id) REFERENCES miniapp_school_change_requests(account_id, id);

ALTER TABLE ONLY miniapp_school_change_events
    ADD CONSTRAINT miniapp_school_change_events_document_id_fkey FOREIGN KEY (document_id) REFERENCES miniapp_school_change_documents(id);

ALTER TABLE ONLY miniapp_school_change_events
    ADD CONSTRAINT miniapp_school_change_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES miniapp_school_change_requests(id);

ALTER TABLE ONLY miniapp_school_change_requests
    ADD CONSTRAINT miniapp_school_change_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES miniapp_users(account_id);

ALTER TABLE ONLY miniapp_session_families
    ADD CONSTRAINT miniapp_session_families_replacement_id_account_id_fkey FOREIGN KEY (replacement_id, account_id) REFERENCES miniapp_session_families(id, account_id);

ALTER TABLE ONLY miniapp_users
    ADD CONSTRAINT miniapp_users_account_id_avatar_asset_id_fkey FOREIGN KEY (account_id, avatar_asset_id) REFERENCES miniapp_avatar_assets(owner_id, id) DEFERRABLE;

ALTER TABLE ONLY verification_audit
    ADD CONSTRAINT verification_audit_application_id_fkey FOREIGN KEY (application_id) REFERENCES verification_applications(id);

ALTER TABLE ONLY verification_materials
    ADD CONSTRAINT verification_materials_application_id_fkey FOREIGN KEY (application_id) REFERENCES verification_applications(id);

ALTER TABLE ONLY verification_qualifications
    ADD CONSTRAINT verification_qualifications_id_fkey FOREIGN KEY (id) REFERENCES verification_applications(id);

ALTER TABLE ONLY verification_student_numbers
    ADD CONSTRAINT verification_student_numbers_application_id_fkey FOREIGN KEY (application_id) REFERENCES verification_applications(id);
