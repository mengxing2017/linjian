CREATE TABLE posts (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    author_id uuid NOT NULL,
    title text NOT NULL,
    content text NOT NULL,
    tags jsonb DEFAULT '[]'::jsonb NOT NULL,
    audit_status text DEFAULT 'pending'::text NOT NULL,
    visibility text DEFAULT 'visible'::text NOT NULL,
    browse bigint DEFAULT 0 NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_via text NOT NULL,
    content_revision bigint DEFAULT 1 NOT NULL,
    approved_snapshot_id uuid,
    source_projection text DEFAULT 'message_v1'::text NOT NULL,
    is_top boolean DEFAULT false NOT NULL,
    sort_order bigint DEFAULT 0 NOT NULL,
    seed_batch_id uuid,
    display_published_at timestamp with time zone DEFAULT now() NOT NULL,
    image_digest text DEFAULT ''::text NOT NULL,
    audience text DEFAULT 'public'::text NOT NULL,
    admin_author_only boolean DEFAULT false NOT NULL,
    CONSTRAINT posts_audience_check CHECK ((audience = ANY (ARRAY['public'::text, 'author_only'::text]))),
    CONSTRAINT posts_audit_status_check CHECK ((audit_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT posts_check CHECK (((created_via = 'seed'::text) = (seed_batch_id IS NOT NULL))),
    CONSTRAINT posts_content_revision_check CHECK ((content_revision > 0)),
    CONSTRAINT posts_created_via_check CHECK ((created_via = ANY (ARRAY['web'::text, 'miniapp'::text, 'seed'::text]))),
    CONSTRAINT posts_source_projection_check CHECK ((source_projection = 'message_v1'::text)),
    CONSTRAINT posts_visibility_check CHECK ((visibility = ANY (ARRAY['visible'::text, 'hidden'::text, 'offline'::text, 'deleted'::text])))
);

CREATE TABLE comments (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    author_id uuid NOT NULL,
    parent_id uuid,
    root_id uuid NOT NULL,
    content text NOT NULL,
    audit_status text DEFAULT 'pending'::text NOT NULL,
    deleted boolean DEFAULT false NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    visibility text DEFAULT 'visible'::text NOT NULL,
    decision_revision bigint DEFAULT 1 NOT NULL,
    CONSTRAINT comments_audit_status_check CHECK ((audit_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT comments_visibility_check CHECK ((visibility = ANY (ARRAY['visible'::text, 'hidden'::text])))
);

CREATE TABLE blocked_word_imports (
    id uuid NOT NULL,
    school_id uuid,
    actor_id uuid NOT NULL,
    digest text NOT NULL,
    order_revision bigint NOT NULL,
    rows jsonb NOT NULL,
    errors jsonb NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:30:00'::interval) NOT NULL,
    result jsonb
);

CREATE TABLE blocked_word_order_versions (
    scope text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL
);

CREATE TABLE blocked_words (
    id uuid NOT NULL,
    school_id uuid,
    word text NOT NULL,
    remark text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT blocked_words_remark_check CHECK ((char_length(remark) <= 255)),
    CONSTRAINT blocked_words_word_check CHECK (((char_length(word) >= 1) AND (char_length(word) <= 100) AND (word = btrim(word))))
);

CREATE TABLE cases (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    post_id uuid,
    content text NOT NULL,
    contact text DEFAULT ''::text NOT NULL,
    state text DEFAULT 'open'::text NOT NULL,
    resolution text DEFAULT ''::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    images jsonb DEFAULT '[]'::jsonb NOT NULL,
    handled_at timestamp with time zone,
    handled_by uuid,
    feedback_type text,
    submitted_ip inet,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    submission_key uuid,
    comment_id uuid,
    reason_category text,
    comment_evidence jsonb,
    CONSTRAINT cases_check CHECK (((feedback_type IS NULL) OR ((kind = 'feedback'::text) AND (feedback_type = ANY (ARRAY['product_suggestion'::text, 'bug_report'::text, 'other'::text]))))),
    CONSTRAINT cases_comment_fields CHECK ((((comment_id IS NULL) AND (reason_category IS NULL) AND (comment_evidence IS NULL)) OR ((kind = 'report'::text) AND (post_id IS NOT NULL) AND (comment_id IS NOT NULL) AND (reason_category IS NOT NULL) AND (reason_category = ANY (ARRAY['spam'::text, 'harassment'::text, 'privacy'::text, 'other'::text])) AND (comment_evidence IS NOT NULL) AND (jsonb_typeof(comment_evidence) = 'object'::text)))),
    CONSTRAINT cases_handling_metadata CHECK ((((handled_at IS NULL) = (handled_by IS NULL)) AND ((state <> 'open'::text) OR (handled_at IS NULL)))),
    CONSTRAINT cases_kind_check CHECK ((kind = ANY (ARRAY['report'::text, 'feedback'::text]))),
    CONSTRAINT cases_state_check CHECK ((state = ANY (ARRAY['open'::text, 'resolved'::text, 'dismissed'::text]))),
    CONSTRAINT feedback_type_required CHECK (((kind <> 'feedback'::text) OR ((feedback_type IS NOT NULL) AND (feedback_type = ANY (ARRAY['product_suggestion'::text, 'bug_report'::text, 'other'::text])))))
);

CREATE TABLE comment_content_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    comment_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE comment_notification_deliveries (
    school_id uuid NOT NULL,
    comment_id uuid NOT NULL,
    account_id uuid NOT NULL
);

CREATE TABLE comment_reactions (
    school_id uuid NOT NULL,
    comment_id uuid NOT NULL,
    account_id uuid NOT NULL
);

CREATE TABLE community_profile_preferences (
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    likes_visibility text DEFAULT 'private'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT community_profile_preferences_likes_visibility_check CHECK ((likes_visibility = ANY (ARRAY['private'::text, 'public'::text]))),
    CONSTRAINT community_profile_preferences_revision_check CHECK ((revision > 0))
);

CREATE TABLE follows (
    school_id uuid NOT NULL,
    follower_id uuid NOT NULL,
    target_id uuid NOT NULL,
    CONSTRAINT follows_check CHECK ((follower_id <> target_id))
);

CREATE TABLE moderation_events (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    actor_id uuid,
    object_id uuid NOT NULL,
    object_kind text NOT NULL,
    decision text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decision_source text DEFAULT 'human'::text NOT NULL,
    content_revision bigint,
    policy_revision bigint,
    policy_mode text,
    review_digest text,
    CONSTRAINT moderation_evidence CHECK ((((decision_source = 'human'::text) AND (actor_id IS NOT NULL) AND COALESCE((content_revision > 0), false)) OR ((decision_source = 'automatic'::text) AND (actor_id IS NULL) AND (decision = 'approved'::text) AND COALESCE(((content_revision > 0) AND (policy_revision > 0) AND (policy_mode = 'auto'::text)), false) AND (review_digest IS NOT NULL))))
);

CREATE TABLE notifications (
    id uuid NOT NULL,
    school_id uuid,
    account_id uuid NOT NULL,
    scope text DEFAULT 'school'::text NOT NULL,
    payload jsonb,
    kind text NOT NULL,
    object_id uuid,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT notifications_scope_check CHECK ((((scope = 'school'::text) AND (school_id IS NOT NULL) AND (payload IS NULL)) OR ((scope = 'account'::text) AND (school_id IS NULL) AND (kind = ANY (ARRAY['school_change_result'::text, 'verification_result'::text])) AND (object_id IS NOT NULL) AND (payload IS NOT NULL) AND (jsonb_typeof(payload) = 'object'::text))))
);

CREATE TABLE post_content_preferences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    post_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE post_images (
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    asset_id uuid NOT NULL,
    "position" smallint NOT NULL,
    purpose text DEFAULT 'post_image'::text NOT NULL,
    CONSTRAINT post_images_position_check CHECK ((("position" >= 0) AND ("position" <= 8))),
    CONSTRAINT post_images_purpose_check CHECK ((purpose = 'post_image'::text))
);

CREATE TABLE post_import_jobs (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    digest text NOT NULL,
    rows jsonb NOT NULL,
    errors jsonb NOT NULL,
    state text DEFAULT 'preview'::text NOT NULL,
    result jsonb DEFAULT '[]'::jsonb NOT NULL,
    idempotency_key uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:30:00'::interval) NOT NULL,
    CONSTRAINT post_import_jobs_state_check CHECK ((state = ANY (ARRAY['preview'::text, 'committed'::text, 'expired'::text])))
);

CREATE TABLE post_order_versions (
    school_id uuid NOT NULL,
    revision bigint DEFAULT 1 NOT NULL
);

CREATE TABLE post_reactions (
    school_id uuid NOT NULL,
    post_id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    CONSTRAINT post_reactions_kind_check CHECK ((kind = ANY (ARRAY['like'::text, 'collect'::text])))
);

CREATE TABLE post_read_versions (
    school_id uuid NOT NULL,
    version uuid NOT NULL
);

CREATE TABLE post_seed_batches (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    created_by uuid NOT NULL,
    name text NOT NULL,
    state text DEFAULT 'preview'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    preview_digest text NOT NULL,
    policy_digest text NOT NULL,
    preview_payload jsonb NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:30:00'::interval) NOT NULL,
    commit_idempotency_key uuid,
    commit_request_digest text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    committed_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    revoke_reason text,
    CONSTRAINT post_seed_batches_check CHECK (((state = 'preview'::text) = (committed_at IS NULL))),
    CONSTRAINT post_seed_batches_check1 CHECK (((state = 'revoked'::text) = (revoked_at IS NOT NULL))),
    CONSTRAINT post_seed_batches_check2 CHECK (((state = 'preview'::text) = (commit_idempotency_key IS NULL))),
    CONSTRAINT post_seed_batches_name_check CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 100))),
    CONSTRAINT post_seed_batches_state_check CHECK ((state = ANY (ARRAY['preview'::text, 'committed'::text, 'revoked'::text])))
);

CREATE TABLE post_seed_items (
    batch_id uuid NOT NULL,
    school_id uuid NOT NULL,
    row_number integer NOT NULL,
    post_id uuid NOT NULL,
    author_id uuid NOT NULL,
    CONSTRAINT post_seed_items_row_number_check CHECK (((row_number >= 1) AND (row_number <= 50)))
);

CREATE TABLE report_dispositions (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    case_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    request_id uuid NOT NULL,
    command jsonb NOT NULL,
    result jsonb NOT NULL
);

CREATE TABLE school_hot_rankings (
    school_id uuid NOT NULL,
    week_enabled boolean DEFAULT true NOT NULL,
    month_enabled boolean DEFAULT false NOT NULL,
    week_limit smallint DEFAULT 10 NOT NULL,
    month_limit smallint DEFAULT 10 NOT NULL,
    default_period text DEFAULT 'week'::text,
    revision bigint DEFAULT 0 NOT NULL,
    CONSTRAINT school_hot_rankings_check CHECK (
CASE default_period
    WHEN 'week'::text THEN week_enabled
    WHEN 'month'::text THEN month_enabled
    ELSE ((default_period IS NULL) AND (NOT week_enabled) AND (NOT month_enabled))
END),
    CONSTRAINT school_hot_rankings_month_limit_check CHECK (((month_limit >= 1) AND (month_limit <= 20))),
    CONSTRAINT school_hot_rankings_revision_check CHECK ((revision >= 0)),
    CONSTRAINT school_hot_rankings_week_limit_check CHECK (((week_limit >= 1) AND (week_limit <= 20)))
);

CREATE TABLE school_hot_recommendations (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    period text NOT NULL,
    post_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    priority integer NOT NULL,
    reason text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    terminated_at timestamp with time zone,
    termination text,
    CONSTRAINT school_hot_recommendations_check CHECK (((terminated_at IS NULL) = (termination IS NULL))),
    CONSTRAINT school_hot_recommendations_check1 CHECK (((ends_at > starts_at) AND ((ends_at - starts_at) <=
CASE period
    WHEN 'week'::text THEN '168:00:00'::interval
    ELSE '720:00:00'::interval
END))),
    CONSTRAINT school_hot_recommendations_period_check CHECK ((period = ANY (ARRAY['week'::text, 'month'::text]))),
    CONSTRAINT school_hot_recommendations_priority_check CHECK (((priority >= 1) AND (priority <= 9999))),
    CONSTRAINT school_hot_recommendations_reason_check CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 500))),
    CONSTRAINT school_hot_recommendations_termination_check CHECK ((termination = ANY (ARRAY['withdrawn'::text, 'post_unavailable'::text])))
);

ALTER TABLE ONLY blocked_word_imports
    ADD CONSTRAINT blocked_word_imports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY blocked_word_order_versions
    ADD CONSTRAINT blocked_word_order_versions_pkey PRIMARY KEY (scope);

ALTER TABLE ONLY blocked_words
    ADD CONSTRAINT blocked_words_pkey PRIMARY KEY (id);

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE ONLY comment_content_preferences
    ADD CONSTRAINT comment_content_preferences_pkey PRIMARY KEY (id);

ALTER TABLE ONLY comment_content_preferences
    ADD CONSTRAINT comment_content_preferences_school_id_account_id_comment_id_key UNIQUE (school_id, account_id, comment_id);

ALTER TABLE ONLY comment_notification_deliveries
    ADD CONSTRAINT comment_notification_deliveries_pkey PRIMARY KEY (school_id, comment_id, account_id);

ALTER TABLE ONLY comment_reactions
    ADD CONSTRAINT comment_reactions_pkey PRIMARY KEY (comment_id, account_id);

ALTER TABLE ONLY comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY comments
    ADD CONSTRAINT comments_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE ONLY comments
    ADD CONSTRAINT comments_school_id_post_id_id_key UNIQUE (school_id, post_id, id);

ALTER TABLE ONLY community_profile_preferences
    ADD CONSTRAINT community_profile_preferences_pkey PRIMARY KEY (school_id, account_id);

ALTER TABLE ONLY follows
    ADD CONSTRAINT follows_pkey PRIMARY KEY (school_id, follower_id, target_id);

ALTER TABLE ONLY moderation_events
    ADD CONSTRAINT moderation_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY post_content_preferences
    ADD CONSTRAINT post_content_preferences_pkey PRIMARY KEY (id);

ALTER TABLE ONLY post_content_preferences
    ADD CONSTRAINT post_content_preferences_school_id_account_id_post_id_key UNIQUE (school_id, account_id, post_id);

ALTER TABLE ONLY post_images
    ADD CONSTRAINT post_images_pkey PRIMARY KEY (school_id, post_id, "position");

ALTER TABLE ONLY post_images
    ADD CONSTRAINT post_images_school_id_post_id_asset_id_key UNIQUE (school_id, post_id, asset_id);

ALTER TABLE ONLY post_import_jobs
    ADD CONSTRAINT post_import_jobs_actor_id_school_id_idempotency_key_key UNIQUE (actor_id, school_id, idempotency_key);

ALTER TABLE ONLY post_import_jobs
    ADD CONSTRAINT post_import_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY post_order_versions
    ADD CONSTRAINT post_order_versions_pkey PRIMARY KEY (school_id);

ALTER TABLE ONLY post_reactions
    ADD CONSTRAINT post_reactions_pkey PRIMARY KEY (post_id, account_id, kind);

ALTER TABLE ONLY post_read_versions
    ADD CONSTRAINT post_read_versions_pkey PRIMARY KEY (school_id);

ALTER TABLE ONLY post_seed_batches
    ADD CONSTRAINT post_seed_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY post_seed_batches
    ADD CONSTRAINT post_seed_batches_school_id_created_by_commit_idempotency_k_key UNIQUE (school_id, created_by, commit_idempotency_key);

ALTER TABLE ONLY post_seed_batches
    ADD CONSTRAINT post_seed_batches_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE ONLY post_seed_items
    ADD CONSTRAINT post_seed_items_pkey PRIMARY KEY (batch_id, row_number);

ALTER TABLE ONLY post_seed_items
    ADD CONSTRAINT post_seed_items_post_id_key UNIQUE (post_id);

ALTER TABLE ONLY posts
    ADD CONSTRAINT posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY posts
    ADD CONSTRAINT posts_school_id_id_key UNIQUE (school_id, id);

ALTER TABLE ONLY report_dispositions
    ADD CONSTRAINT report_dispositions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY report_dispositions
    ADD CONSTRAINT report_dispositions_school_id_case_id_key UNIQUE (school_id, case_id);

ALTER TABLE ONLY school_hot_rankings
    ADD CONSTRAINT school_hot_rankings_pkey PRIMARY KEY (school_id);

ALTER TABLE ONLY school_hot_recommendations
    ADD CONSTRAINT school_hot_recommendations_pkey PRIMARY KEY (id);

CREATE UNIQUE INDEX blocked_words_global_unique ON blocked_words USING btree (lower(word)) WHERE (school_id IS NULL);

CREATE INDEX blocked_words_order ON blocked_words USING btree (school_id, sort_order DESC, id);

CREATE UNIQUE INDEX blocked_words_school_unique ON blocked_words USING btree (school_id, lower(word)) WHERE (school_id IS NOT NULL);

CREATE INDEX cases_comment_lookup ON cases USING btree (school_id, comment_id, created_at DESC) WHERE ((comment_id IS NOT NULL) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX cases_open_comment_report ON cases USING btree (school_id, account_id, comment_id) WHERE ((comment_id IS NOT NULL) AND (state = 'open'::text) AND (deleted_at IS NULL));

CREATE INDEX cases_report_post_queue ON cases USING btree (school_id, post_id, created_at, id) WHERE ((kind = 'report'::text) AND (comment_id IS NULL) AND (deleted_at IS NULL));

CREATE INDEX cases_school ON cases USING btree (school_id, state, created_at DESC);

CREATE INDEX comment_hot_valid ON comments USING btree (school_id, post_id) WHERE ((audit_status = 'approved'::text) AND (visibility = 'visible'::text) AND (NOT deleted));

CREATE INDEX comment_management_visibility ON comments USING btree (school_id, visibility, created_at DESC, id DESC) WHERE (NOT deleted);

CREATE INDEX comment_post ON comments USING btree (school_id, post_id, created_at);

CREATE INDEX comment_preferences_page ON comment_content_preferences USING btree (school_id, account_id, created_at DESC, id DESC);

CREATE INDEX comment_thread_replies ON comments USING btree (school_id, post_id, root_id, created_at, id);

CREATE INDEX comment_thread_roots ON comments USING btree (school_id, post_id, created_at DESC, id DESC) WHERE (parent_id IS NULL);

CREATE INDEX comments_deleted_management ON comments USING btree (school_id, created_at DESC, id DESC) WHERE deleted;

CREATE INDEX feedback_management ON cases USING btree (school_id, feedback_type, state, created_at DESC, id) WHERE ((kind = 'feedback'::text) AND (deleted_at IS NULL));

CREATE UNIQUE INDEX feedback_submission ON cases USING btree (account_id, school_id, submission_key) WHERE (submission_key IS NOT NULL);

CREATE INDEX follows_reverse ON follows USING btree (school_id, target_id, follower_id);

CREATE INDEX moderation_object_history ON moderation_events USING btree (school_id, object_kind, object_id, created_at DESC, id DESC);

CREATE INDEX notification_owner ON notifications USING btree (school_id, account_id, created_at DESC);

CREATE INDEX notifications_account_order ON notifications USING btree (account_id, created_at DESC, id DESC);

CREATE INDEX notifications_account_unread ON notifications USING btree (account_id, scope) WHERE (read_at IS NULL);

CREATE UNIQUE INDEX notifications_school_change_result_unique ON notifications USING btree (account_id, kind, object_id) WHERE ((scope = 'account'::text) AND (kind = 'school_change_result'::text));

CREATE INDEX post_display_feed ON posts USING btree (school_id, is_top DESC, sort_order DESC, display_published_at DESC, id);

CREATE INDEX post_hot_public_window ON posts USING btree (school_id, display_published_at DESC, id) INCLUDE (title) WHERE ((audit_status = 'approved'::text) AND (visibility = 'visible'::text));

CREATE INDEX post_images_asset ON post_images USING btree (asset_id, post_id);

CREATE INDEX post_images_post ON post_images USING btree (post_id, "position") INCLUDE (asset_id, school_id);

CREATE INDEX post_import_expiration ON post_import_jobs USING btree (expires_at) WHERE (state = 'preview'::text);

CREATE INDEX post_management_order ON posts USING btree (school_id, is_top DESC, sort_order DESC, created_at DESC, id) WHERE (visibility <> 'deleted'::text);

CREATE INDEX post_preferences_page ON post_content_preferences USING btree (school_id, account_id, created_at DESC, id DESC);

CREATE INDEX post_public_order ON posts USING btree (school_id, is_top DESC, sort_order DESC, created_at DESC, id) WHERE ((visibility = 'visible'::text) AND (audit_status = 'approved'::text));

CREATE INDEX post_read_seed_publication ON posts USING btree (school_id, display_published_at) WHERE ((created_via = 'seed'::text) AND (audience = 'public'::text) AND (audit_status = 'approved'::text) AND (visibility = 'visible'::text) AND (NOT admin_author_only));

CREATE INDEX post_seed_batch_list ON post_seed_batches USING btree (school_id, created_at DESC, id);

CREATE INDEX post_seed_batch_posts ON posts USING btree (seed_batch_id, id) WHERE (seed_batch_id IS NOT NULL);

CREATE INDEX posts_user_school_counts ON posts USING btree (school_id, author_id) WHERE (visibility <> 'deleted'::text);

CREATE INDEX profile_comments_author ON comments USING btree (school_id, author_id, created_at DESC, id DESC) WHERE (NOT deleted);

CREATE INDEX profile_followers ON follows USING btree (school_id, target_id, follower_id);

CREATE INDEX profile_posts_author ON posts USING btree (school_id, author_id, display_published_at DESC, id DESC) WHERE (visibility <> 'deleted'::text);

CREATE INDEX profile_reactions_actor ON post_reactions USING btree (school_id, account_id, kind, post_id);

CREATE INDEX reaction_hot_likes ON post_reactions USING btree (school_id, post_id) WHERE (kind = 'like'::text);

CREATE INDEX school_hot_recommendation_post ON school_hot_recommendations USING btree (school_id, post_id) WHERE (terminated_at IS NULL);

CREATE INDEX school_hot_recommendation_schedule ON school_hot_recommendations USING btree (school_id, period, ends_at, starts_at) WHERE (terminated_at IS NULL);

CREATE INDEX statistics_comments_author_time ON comments USING btree (author_id, created_at, school_id);

CREATE INDEX statistics_comments_time ON comments USING btree (school_id, created_at);

CREATE INDEX statistics_posts_author_time ON posts USING btree (author_id, created_at, school_id);

CREATE INDEX statistics_posts_time ON posts USING btree (school_id, created_at);

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_comment_target FOREIGN KEY (school_id, post_id, comment_id) REFERENCES comments(school_id, post_id, id);

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_school_id_post_id_fkey FOREIGN KEY (school_id, post_id) REFERENCES posts(school_id, id) DEFERRABLE;

ALTER TABLE ONLY comment_content_preferences
    ADD CONSTRAINT comment_content_preferences_school_id_comment_id_fkey FOREIGN KEY (school_id, comment_id) REFERENCES comments(school_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY comment_notification_deliveries
    ADD CONSTRAINT comment_notification_deliveries_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES comments(id) DEFERRABLE;

ALTER TABLE ONLY comment_reactions
    ADD CONSTRAINT comment_reactions_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES comments(id) DEFERRABLE;

ALTER TABLE ONLY comments
    ADD CONSTRAINT comments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES comments(id) DEFERRABLE;

ALTER TABLE ONLY comments
    ADD CONSTRAINT comments_root_id_fkey FOREIGN KEY (root_id) REFERENCES comments(id) DEFERRABLE;

ALTER TABLE ONLY comments
    ADD CONSTRAINT comments_school_id_post_id_fkey FOREIGN KEY (school_id, post_id) REFERENCES posts(school_id, id) DEFERRABLE;

ALTER TABLE ONLY post_content_preferences
    ADD CONSTRAINT post_content_preferences_school_id_post_id_fkey FOREIGN KEY (school_id, post_id) REFERENCES posts(school_id, id) ON DELETE CASCADE;

ALTER TABLE ONLY post_images
    ADD CONSTRAINT post_images_school_id_post_id_fkey FOREIGN KEY (school_id, post_id) REFERENCES posts(school_id, id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY post_reactions
    ADD CONSTRAINT post_reactions_school_id_post_id_fkey FOREIGN KEY (school_id, post_id) REFERENCES posts(school_id, id) DEFERRABLE;

ALTER TABLE ONLY post_seed_items
    ADD CONSTRAINT post_seed_items_school_id_batch_id_fkey FOREIGN KEY (school_id, batch_id) REFERENCES post_seed_batches(school_id, id);

ALTER TABLE ONLY post_seed_items
    ADD CONSTRAINT post_seed_items_school_id_post_id_fkey FOREIGN KEY (school_id, post_id) REFERENCES posts(school_id, id);

ALTER TABLE ONLY posts
    ADD CONSTRAINT posts_school_id_seed_batch_id_fkey FOREIGN KEY (school_id, seed_batch_id) REFERENCES post_seed_batches(school_id, id);

ALTER TABLE ONLY report_dispositions
    ADD CONSTRAINT report_dispositions_school_id_case_id_fkey FOREIGN KEY (school_id, case_id) REFERENCES cases(school_id, id);
