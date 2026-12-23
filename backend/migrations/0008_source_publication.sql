CREATE TABLE forum_message_advertisement_snapshots (
    event_id uuid NOT NULL,
    school_id uuid NOT NULL,
    advertisement_id uuid,
    revision_id uuid,
    content text,
    result text NOT NULL,
    base_length integer NOT NULL,
    final_length integer NOT NULL,
    composition_version text NOT NULL,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT forum_message_advertisement_snapshots_base_length_check CHECK (((base_length >= 1) AND (base_length <= 200))),
    CONSTRAINT forum_message_advertisement_snapshots_check CHECK ((((result = 'no_approved_advertisement'::text) AND (advertisement_id IS NULL) AND (revision_id IS NULL) AND (content IS NULL) AND (base_length = final_length)) OR ((result = 'applied'::text) AND (advertisement_id IS NOT NULL) AND (revision_id IS NOT NULL) AND (content IS NOT NULL) AND (final_length = ((base_length + length(content)) +
2))) OR ((result = 'message_budget_exceeded'::text) AND (advertisement_id IS NOT NULL) AND (revision_id IS NOT NULL) AND (content IS NOT NULL) AND (((base_length + length(content)) +
2) > 200) AND (base_length = final_length)))),
    CONSTRAINT forum_message_advertisement_snapshots_composition_version_check CHECK ((composition_version = 'summary-20-ad-tail-v2'::text)),
    CONSTRAINT forum_message_advertisement_snapshots_final_length_check CHECK (((final_length >= 1) AND (final_length <= 200))),
    CONSTRAINT forum_message_advertisement_snapshots_result_check CHECK ((result = ANY (ARRAY['applied'::text, 'no_approved_advertisement'::text, 'message_budget_exceeded'::text])))
);

CREATE TABLE forum_outbox (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    sequence bigint NOT NULL,
    payload jsonb NOT NULL,
    request_body text,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    receipt_id text,
    receipt_status text,
    receipt_summary jsonb,
    last_error text,
    accepted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    connection_version uuid,
    source_id uuid,
    route_id text,
    schema_version integer DEFAULT 2 NOT NULL,
    signature_version integer DEFAULT 2 NOT NULL,
    body_sha256 text,
    blocked_reason text,
    blocked_at timestamp with time zone,
    auth_failure_count integer DEFAULT 0 NOT NULL,
    binding_version uuid,
    delivery_state text DEFAULT 'ready'::text NOT NULL,
    frozen_at timestamp with time zone,
    lease_token uuid,
    lease_until timestamp with time zone,
    recovery_reason text,
    source_origin text,
    publication_snapshot_id uuid,
    projection_version text DEFAULT 'message_v1'::text NOT NULL,
    message_version text,
    trigger_type text NOT NULL,
    CONSTRAINT forum_message_projection CHECK ((projection_version = 'message_v1'::text)),
    CONSTRAINT forum_outbox_complete_snapshot CHECK (((request_body IS NULL) OR ((connection_version IS NOT NULL) AND (source_id IS NOT NULL) AND (route_id IS NOT NULL) AND (body_sha256 IS NOT NULL)))),
    CONSTRAINT forum_outbox_delivery_state CHECK ((delivery_state = ANY (ARRAY['waiting_binding'::text, 'waiting_configuration'::text, 'paused'::text, 'preparing_content'::text, 'ready'::text, 'in_flight'::text, 'retry_wait'::text, 'blocked'::text, 'accepted'::text, 'cancelled'::text]))),
    CONSTRAINT forum_outbox_schema_version_check CHECK ((schema_version = 2)),
    CONSTRAINT forum_outbox_signature_version_check CHECK ((signature_version = 2)),
    CONSTRAINT forum_outbox_trigger_type_check CHECK ((trigger_type = ANY (ARRAY['review_publication'::text, 'manual_recommendation'::text]))),
    CONSTRAINT forum_prepared_before_delivery CHECK (((delivery_state <> ALL (ARRAY['ready'::text, 'in_flight'::text, 'retry_wait'::text, 'accepted'::text])) OR (request_body IS NOT NULL))),
    CONSTRAINT forum_received_receipt CHECK (((receipt_status IS NULL) OR (receipt_status = 'received'::text)))
);

CREATE TABLE forum_post_recommendations (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    publication_snapshot_id uuid NOT NULL,
    post_revision bigint NOT NULL,
    content_revision bigint NOT NULL,
    idempotency_key uuid NOT NULL,
    request_digest text NOT NULL,
    event_id uuid NOT NULL,
    CONSTRAINT forum_post_recommendations_reason_check CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE forum_publication_preparations (
    event_id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error_code text,
    lease_token uuid,
    lease_until timestamp with time zone,
    link_asset_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    resolved_policy jsonb,
    CONSTRAINT forum_publication_preparations_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'generating'::text, 'retry_wait'::text, 'blocked'::text, 'completed'::text, 'superseded'::text])))
);

CREATE TABLE forum_publication_snapshots (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    author_id uuid NOT NULL,
    content_revision bigint NOT NULL,
    approved_post_revision bigint NOT NULL,
    moderation_event_id uuid NOT NULL,
    moderator_id uuid,
    approved_at timestamp with time zone DEFAULT now() NOT NULL,
    title text NOT NULL,
    content text NOT NULL,
    images jsonb NOT NULL,
    tags jsonb NOT NULL,
    content_digest text NOT NULL,
    summary text NOT NULL,
    summary_algorithm text NOT NULL,
    preview_digest text NOT NULL,
    link_policy jsonb NOT NULL,
    decision_source text DEFAULT 'human'::text NOT NULL,
    policy_revision bigint,
    CONSTRAINT forum_publication_snapshots_summary_algorithm_check CHECK ((summary_algorithm = 'plain-v1'::text)),
    CONSTRAINT publication_decision_source CHECK ((((decision_source = 'human'::text) AND (moderator_id IS NOT NULL)) OR ((decision_source = 'automatic'::text) AND (moderator_id IS NULL) AND COALESCE((policy_revision > 0), false))))
);

CREATE TABLE forum_source_terminations (
    event_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT forum_source_terminations_reason_check CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)))
);

CREATE TABLE forum_source_versions (
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    sequence bigint NOT NULL,
    available boolean NOT NULL,
    delivery_intent boolean DEFAULT true NOT NULL,
    CONSTRAINT forum_source_versions_sequence_check CHECK ((sequence > 0))
);

CREATE TABLE migration_runs (
    id uuid NOT NULL,
    source_hash text NOT NULL,
    summary jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE miniapp_link_assets (
    id uuid NOT NULL,
    cache_key text NOT NULL,
    app_id text NOT NULL,
    policy jsonb NOT NULL,
    page_path text NOT NULL,
    canonical_query text NOT NULL,
    page_title text NOT NULL,
    link_type text NOT NULL,
    permanent boolean NOT NULL,
    link text NOT NULL,
    generated_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT miniapp_link_assets_check CHECK ((permanent = (expires_at IS NULL))),
    CONSTRAINT miniapp_link_assets_link_check CHECK (((length(link) >= 1) AND (length(link) <= 4096))),
    CONSTRAINT miniapp_link_assets_link_type_check CHECK ((link_type = ANY (ARRAY['short_link'::text, 'url_link'::text])))
);

CREATE TABLE miniapp_link_leases (
    cache_key text NOT NULL,
    lease_token uuid NOT NULL,
    lease_until timestamp with time zone NOT NULL
);

CREATE TABLE miniapp_token_cache (
    credential_scope text NOT NULL,
    token text,
    expires_at timestamp with time zone,
    generation uuid,
    lease_token uuid,
    lease_until timestamp with time zone
);

CREATE TABLE publication_snapshot_images (
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    asset_id uuid NOT NULL,
    "position" smallint NOT NULL,
    purpose text DEFAULT 'post_image'::text NOT NULL,
    CONSTRAINT publication_snapshot_images_position_check CHECK ((("position" >= 0) AND ("position" <= 8))),
    CONSTRAINT publication_snapshot_images_purpose_check CHECK ((purpose = 'post_image'::text))
);

CREATE TABLE school_message_advertisement_decisions (
    id uuid NOT NULL,
    revision_id uuid NOT NULL,
    advertisement_id uuid NOT NULL,
    school_id uuid NOT NULL,
    decision text NOT NULL,
    reason text NOT NULL,
    reviewer_id uuid NOT NULL,
    reviewed_at timestamp with time zone DEFAULT now() NOT NULL,
    review_digest text NOT NULL,
    CONSTRAINT school_message_advertisement_decisions_check CHECK (((length(reason) <= 500) AND ((decision = 'approve'::text) OR (length(btrim(reason)) > 0)))),
    CONSTRAINT school_message_advertisement_decisions_decision_check CHECK ((decision = ANY (ARRAY['approve'::text, 'reject'::text]))),
    CONSTRAINT school_message_advertisement_decisions_review_digest_check CHECK ((review_digest ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE school_message_advertisement_revisions (
    id uuid NOT NULL,
    advertisement_id uuid NOT NULL,
    school_id uuid NOT NULL,
    number bigint NOT NULL,
    content text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    normalization_version text DEFAULT 'plain-text-v1'::text NOT NULL,
    review_digest text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    submitted_by uuid,
    submitted_at timestamp with time zone,
    CONSTRAINT school_message_advertisement_revisi_normalization_version_check CHECK ((normalization_version = 'plain-text-v1'::text)),
    CONSTRAINT school_message_advertisement_revisions_check CHECK ((((status = ANY (ARRAY['draft'::text, 'withdrawn'::text])) AND (review_digest IS NULL) AND (submitted_by IS NULL) AND (submitted_at IS NULL)) OR ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])) AND (review_digest IS NOT NULL) AND (review_digest ~ '^[0-9a-f]{64}$'::text) AND (submitted_by IS NOT NULL) AND (submitted_at IS NOT NULL)))),
    CONSTRAINT school_message_advertisement_revisions_number_check CHECK ((number > 0)),
    CONSTRAINT school_message_advertisement_revisions_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text]))),
    CONSTRAINT school_message_advertisement_revisions_version_check CHECK ((version > 0))
);

CREATE TABLE school_message_advertisements (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    current_revision_id uuid,
    version bigint DEFAULT 1 NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    deletion_kind text,
    deletion_reason text,
    CONSTRAINT school_message_advertisements_check CHECK ((((deleted_at IS NULL) AND (deleted_by IS NULL) AND (deletion_kind IS NULL) AND (deletion_reason IS NULL)) OR ((deleted_at IS NOT NULL) AND (deleted_by IS NOT NULL) AND (deletion_kind IS NOT NULL) AND (current_revision_id IS NULL) AND ((deletion_kind = 'school_delete'::text) OR ((COALESCE(length(btrim(deletion_reason)), 0) >= 1) AND (COALESCE(length(btrim(deletion_reason)), 0) <= 500)))))),
    CONSTRAINT school_message_advertisements_deletion_kind_check CHECK ((deletion_kind = ANY (ARRAY['school_delete'::text, 'platform_remove'::text]))),
    CONSTRAINT school_message_advertisements_version_check CHECK ((version > 0))
);

CREATE TABLE school_source_binding_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    binding_id uuid NOT NULL,
    school_id uuid NOT NULL,
    revision bigint NOT NULL,
    connection_version uuid NOT NULL,
    source_id uuid NOT NULL,
    origin text NOT NULL,
    route_id text NOT NULL,
    active boolean NOT NULL,
    checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_id uuid
);

CREATE TABLE school_source_bindings (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    connection_version uuid NOT NULL,
    source_id uuid NOT NULL,
    origin text NOT NULL,
    route_id text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    checked_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE source_active_configuration (
    singleton boolean DEFAULT true NOT NULL,
    connection_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT source_active_configuration_singleton_check CHECK (singleton)
);

CREATE TABLE source_connection_versions (
    id uuid NOT NULL,
    connection_id uuid NOT NULL,
    revision bigint NOT NULL,
    source_id uuid NOT NULL,
    origin text NOT NULL,
    schema_version integer DEFAULT 2 NOT NULL,
    signature_version integer DEFAULT 2 NOT NULL,
    key_id text NOT NULL
);

CREATE TABLE source_connections (
    id uuid NOT NULL,
    name text NOT NULL,
    source_id uuid NOT NULL,
    origin text NOT NULL,
    key_id text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    checked_at timestamp with time zone,
    expires_at timestamp with time zone,
    capability jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE source_import_batches (
    id uuid NOT NULL,
    delivery_intent boolean DEFAULT false NOT NULL,
    CONSTRAINT source_import_batches_delivery_intent_check CHECK ((NOT delivery_intent))
);

CREATE TABLE source_imported_posts (
    post_id uuid NOT NULL,
    batch_id uuid NOT NULL
);

ALTER TABLE ONLY forum_message_advertisement_snapshots
    ADD CONSTRAINT forum_message_advertisement_snapshots_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY forum_outbox
    ADD CONSTRAINT forum_outbox_advertisement_school_key UNIQUE (id, school_id);

ALTER TABLE ONLY forum_outbox
    ADD CONSTRAINT forum_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_event_id_key UNIQUE (event_id);

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_school_id_actor_id_idempotency_k_key UNIQUE (school_id, actor_id, idempotency_key);

ALTER TABLE ONLY forum_publication_preparations
    ADD CONSTRAINT forum_publication_preparations_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY forum_publication_snapshots
    ADD CONSTRAINT forum_publication_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY forum_publication_snapshots
    ADD CONSTRAINT forum_publication_snapshots_post_id_approved_post_revision_key UNIQUE (post_id, approved_post_revision);

ALTER TABLE ONLY forum_publication_snapshots
    ADD CONSTRAINT forum_publication_snapshots_school_id_post_id_id_key UNIQUE (school_id, post_id, id);

ALTER TABLE ONLY forum_source_terminations
    ADD CONSTRAINT forum_source_terminations_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY forum_source_versions
    ADD CONSTRAINT forum_source_versions_pkey PRIMARY KEY (school_id, post_id);

ALTER TABLE ONLY migration_runs
    ADD CONSTRAINT migration_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY migration_runs
    ADD CONSTRAINT migration_runs_source_hash_key UNIQUE (source_hash);

ALTER TABLE ONLY miniapp_link_assets
    ADD CONSTRAINT miniapp_link_assets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY miniapp_link_leases
    ADD CONSTRAINT miniapp_link_leases_pkey PRIMARY KEY (cache_key);

ALTER TABLE ONLY miniapp_token_cache
    ADD CONSTRAINT miniapp_token_cache_pkey PRIMARY KEY (credential_scope);

ALTER TABLE ONLY publication_snapshot_images
    ADD CONSTRAINT publication_snapshot_images_pkey PRIMARY KEY (snapshot_id, "position");

ALTER TABLE ONLY publication_snapshot_images
    ADD CONSTRAINT publication_snapshot_images_snapshot_id_asset_id_key UNIQUE (snapshot_id, asset_id);

ALTER TABLE ONLY school_message_advertisement_revisions
    ADD CONSTRAINT school_message_advertisement__id_advertisement_id_school_id_key UNIQUE (id, advertisement_id, school_id);

ALTER TABLE ONLY school_message_advertisement_decisions
    ADD CONSTRAINT school_message_advertisement_decisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY school_message_advertisement_decisions
    ADD CONSTRAINT school_message_advertisement_decisions_revision_id_key UNIQUE (revision_id);

ALTER TABLE ONLY school_message_advertisement_revisions
    ADD CONSTRAINT school_message_advertisement_revisi_advertisement_id_number_key UNIQUE (advertisement_id, number);

ALTER TABLE ONLY school_message_advertisement_revisions
    ADD CONSTRAINT school_message_advertisement_revisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY school_message_advertisements
    ADD CONSTRAINT school_message_advertisements_id_school_id_key UNIQUE (id, school_id);

ALTER TABLE ONLY school_message_advertisements
    ADD CONSTRAINT school_message_advertisements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY school_source_binding_versions
    ADD CONSTRAINT school_source_binding_versions_binding_id_revision_key UNIQUE (binding_id, revision);

ALTER TABLE ONLY school_source_binding_versions
    ADD CONSTRAINT school_source_binding_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_one_per_school UNIQUE (school_id);

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_origin_source_id_route_id_key UNIQUE (origin, source_id, route_id);

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_school_id_connection_id_route_id_key UNIQUE (school_id, connection_id, route_id);

ALTER TABLE ONLY source_active_configuration
    ADD CONSTRAINT source_active_configuration_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY source_connection_versions
    ADD CONSTRAINT source_connection_versions_connection_id_revision_key UNIQUE (connection_id, revision);

ALTER TABLE ONLY source_connection_versions
    ADD CONSTRAINT source_connection_versions_id_connection_id_source_id_origi_key UNIQUE (id, connection_id, source_id, origin);

ALTER TABLE ONLY source_connection_versions
    ADD CONSTRAINT source_connection_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY source_connections
    ADD CONSTRAINT source_connections_id_source_id_origin_key UNIQUE (id, source_id, origin);

ALTER TABLE ONLY source_connections
    ADD CONSTRAINT source_connections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY source_import_batches
    ADD CONSTRAINT source_import_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY source_imported_posts
    ADD CONSTRAINT source_imported_posts_pkey PRIMARY KEY (post_id);

CREATE INDEX forum_message_advertisement_school_history ON forum_message_advertisement_snapshots USING btree (school_id, frozen_at DESC, event_id);

CREATE UNIQUE INDEX forum_outbox_bound_version ON forum_outbox USING btree (school_id, post_id, sequence, source_origin, source_id, route_id);

CREATE INDEX forum_outbox_due ON forum_outbox USING btree (next_attempt_at, created_at);

CREATE INDEX forum_outbox_schedulable ON forum_outbox USING btree (next_attempt_at, id) WHERE (delivery_state = ANY (ARRAY['ready'::text, 'retry_wait'::text, 'in_flight'::text]));

CREATE INDEX forum_outbox_school_state ON forum_outbox USING btree (school_id, delivery_state, created_at);

CREATE UNIQUE INDEX forum_outbox_single_intent ON forum_outbox USING btree (school_id, post_id, sequence);

CREATE UNIQUE INDEX forum_outbox_unbound_version ON forum_outbox USING btree (school_id, post_id, sequence) WHERE (connection_version IS NULL);

CREATE INDEX forum_preparation_due ON forum_publication_preparations USING btree (next_attempt_at, event_id) WHERE (state = ANY (ARRAY['pending'::text, 'retry_wait'::text, 'generating'::text]));

CREATE INDEX forum_recommendation_history ON forum_outbox USING btree (school_id, post_id, created_at DESC, id DESC);

CREATE INDEX miniapp_link_assets_cache ON miniapp_link_assets USING btree (cache_key, generated_at DESC);

CREATE INDEX publication_snapshot_images_asset ON publication_snapshot_images USING btree (asset_id, snapshot_id);

CREATE UNIQUE INDEX school_message_advertisement_one_candidate ON school_message_advertisement_revisions USING btree (advertisement_id) WHERE (status = ANY (ARRAY['draft'::text, 'pending'::text]));

CREATE INDEX school_message_advertisement_review_queue ON school_message_advertisement_revisions USING btree (status, COALESCE(submitted_at, created_at) DESC, id DESC);

CREATE UNIQUE INDEX school_message_advertisements_one_current ON school_message_advertisements USING btree (school_id) WHERE (deleted_at IS NULL);

ALTER TABLE ONLY forum_message_advertisement_snapshots
    ADD CONSTRAINT forum_message_advertisement_s_revision_id_advertisement_id_fkey FOREIGN KEY (revision_id, advertisement_id, school_id) REFERENCES school_message_advertisement_revisions(id, advertisement_id, school_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY forum_message_advertisement_snapshots
    ADD CONSTRAINT forum_message_advertisement_snapshots_event_id_school_id_fkey FOREIGN KEY (event_id, school_id) REFERENCES forum_outbox(id, school_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY forum_outbox
    ADD CONSTRAINT forum_outbox_binding_version_fkey FOREIGN KEY (binding_version) REFERENCES school_source_binding_versions(id) DEFERRABLE;

ALTER TABLE ONLY forum_outbox
    ADD CONSTRAINT forum_outbox_connection_version_fkey FOREIGN KEY (connection_version) REFERENCES source_connection_versions(id) DEFERRABLE;

ALTER TABLE ONLY forum_outbox
    ADD CONSTRAINT forum_outbox_publication_snapshot_id_fkey FOREIGN KEY (publication_snapshot_id) REFERENCES forum_publication_snapshots(id) DEFERRABLE;

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_event_id_fkey FOREIGN KEY (event_id) REFERENCES forum_outbox(id);

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_publication_snapshot_id_fkey FOREIGN KEY (publication_snapshot_id) REFERENCES forum_publication_snapshots(id);

ALTER TABLE ONLY forum_publication_preparations
    ADD CONSTRAINT forum_publication_preparations_event_id_fkey FOREIGN KEY (event_id) REFERENCES forum_outbox(id) DEFERRABLE;

ALTER TABLE ONLY forum_publication_preparations
    ADD CONSTRAINT forum_publication_preparations_link_asset_id_fkey FOREIGN KEY (link_asset_id) REFERENCES miniapp_link_assets(id) DEFERRABLE;

ALTER TABLE ONLY forum_publication_preparations
    ADD CONSTRAINT forum_publication_preparations_snapshot_id_fkey FOREIGN KEY (snapshot_id) REFERENCES forum_publication_snapshots(id) DEFERRABLE;

ALTER TABLE ONLY forum_source_terminations
    ADD CONSTRAINT forum_source_terminations_event_id_fkey FOREIGN KEY (event_id) REFERENCES forum_outbox(id);

ALTER TABLE ONLY publication_snapshot_images
    ADD CONSTRAINT publication_snapshot_images_school_id_post_id_snapshot_id_fkey FOREIGN KEY (school_id, post_id, snapshot_id) REFERENCES forum_publication_snapshots(school_id, post_id, id) DEFERRABLE;

ALTER TABLE ONLY school_message_advertisement_decisions
    ADD CONSTRAINT school_message_advertisement__revision_id_advertisement_id_fkey FOREIGN KEY (revision_id, advertisement_id, school_id) REFERENCES school_message_advertisement_revisions(id, advertisement_id, school_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_message_advertisements
    ADD CONSTRAINT school_message_advertisement_current_fk FOREIGN KEY (current_revision_id, id, school_id) REFERENCES school_message_advertisement_revisions(id, advertisement_id, school_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_message_advertisement_revisions
    ADD CONSTRAINT school_message_advertisement_re_advertisement_id_school_id_fkey FOREIGN KEY (advertisement_id, school_id) REFERENCES school_message_advertisements(id, school_id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_source_binding_versions
    ADD CONSTRAINT school_source_binding_versions_connection_version_fkey FOREIGN KEY (connection_version) REFERENCES source_connection_versions(id) DEFERRABLE;

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES source_connections(id) DEFERRABLE;

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_connection_version_connection_id_so_fkey FOREIGN KEY (connection_version, connection_id, source_id, origin) REFERENCES source_connection_versions(id, connection_id, source_id, origin) DEFERRABLE;

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_connection_version_fkey FOREIGN KEY (connection_version) REFERENCES source_connection_versions(id) DEFERRABLE;

ALTER TABLE ONLY source_active_configuration
    ADD CONSTRAINT source_active_configuration_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES source_connections(id) DEFERRABLE;

ALTER TABLE ONLY source_connection_versions
    ADD CONSTRAINT source_connection_versions_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES source_connections(id) DEFERRABLE;

ALTER TABLE ONLY source_connection_versions
    ADD CONSTRAINT source_connection_versions_connection_id_source_id_origin_fkey FOREIGN KEY (connection_id, source_id, origin) REFERENCES source_connections(id, source_id, origin) DEFERRABLE;

ALTER TABLE ONLY source_import_batches
    ADD CONSTRAINT source_import_batches_id_fkey FOREIGN KEY (id) REFERENCES migration_runs(id) DEFERRABLE;

ALTER TABLE ONLY source_imported_posts
    ADD CONSTRAINT source_imported_posts_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES source_import_batches(id) DEFERRABLE;
