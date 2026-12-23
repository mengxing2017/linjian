CREATE TABLE contact_qr_validations (
    asset_id uuid NOT NULL,
    source_hash text NOT NULL,
    policy_version integer NOT NULL,
    validated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contact_qr_validations_policy_version_check CHECK ((policy_version = 1))
);

CREATE TABLE customer_config (
    singleton boolean DEFAULT true NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    business_asset_id uuid,
    join_asset_id uuid,
    service_asset_id uuid,
    fallback_asset_id uuid,
    note text DEFAULT '添加客服微信后，请备注来意'::text NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT customer_config_note_check CHECK ((char_length(note) <= 255)),
    CONSTRAINT customer_config_singleton_check CHECK (singleton)
);

CREATE TABLE home_menu_imports (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    digest text NOT NULL,
    file_digest text NOT NULL,
    catalog_revision bigint NOT NULL,
    rows jsonb NOT NULL,
    errors jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:30:00'::interval) NOT NULL,
    result jsonb,
    committed_at timestamp with time zone
);

CREATE TABLE home_menu_settings (
    school_id uuid NOT NULL,
    latest_label text DEFAULT '最新'::text NOT NULL,
    latest_visible boolean DEFAULT true NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    catalog_revision bigint DEFAULT 1 NOT NULL,
    CONSTRAINT home_menu_settings_catalog_revision_check CHECK ((catalog_revision > 0)),
    CONSTRAINT home_menu_settings_latest_label_check CHECK (((char_length(btrim(latest_label)) >= 1) AND (char_length(btrim(latest_label)) <= 50))),
    CONSTRAINT home_menu_settings_revision_check CHECK ((revision > 0))
);

CREATE TABLE home_menu_tags (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    name text NOT NULL,
    menu_status text DEFAULT 'shown'::text NOT NULL,
    source_type text DEFAULT 'admin'::text NOT NULL,
    enable_status text DEFAULT 'enabled'::text NOT NULL,
    sort_order bigint DEFAULT 0 NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT home_menu_tags_enable_status_check CHECK ((enable_status = ANY (ARRAY['enabled'::text, 'pending'::text, 'disabled'::text]))),
    CONSTRAINT home_menu_tags_menu_status_check CHECK ((menu_status = ANY (ARRAY['shown'::text, 'hot'::text, 'hidden'::text]))),
    CONSTRAINT home_menu_tags_name_check CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 50)))),
    CONSTRAINT home_menu_tags_revision_check CHECK ((revision > 0)),
    CONSTRAINT home_menu_tags_source_type_check CHECK ((source_type = ANY (ARRAY['admin'::text, 'user'::text])))
);

CREATE TABLE operation_action_events (
    event_id uuid NOT NULL,
    click_id uuid NOT NULL,
    stage text NOT NULL,
    attempt_id uuid NOT NULL,
    outcome text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operation_action_events_outcome_check CHECK ((outcome = ANY (ARRAY['api_success'::text, 'cancel'::text, 'fail'::text, 'copy_success'::text, 'qr_displayed'::text, 'webview_loaded'::text, 'webview_failed'::text]))),
    CONSTRAINT operation_action_events_stage_check CHECK ((stage = ANY (ARRAY['navigation_api'::text, 'clipboard_api'::text, 'qr_display'::text, 'webview_load'::text])))
);

CREATE TABLE operation_config_revisions (
    id uuid NOT NULL,
    revision bigint DEFAULT 0 NOT NULL
);

CREATE TABLE operation_daily_metrics (
    school_id uuid NOT NULL,
    day date NOT NULL,
    resource_id uuid NOT NULL,
    channel text NOT NULL,
    target_version text NOT NULL,
    dimension_key text NOT NULL,
    dimensions jsonb NOT NULL,
    views bigint DEFAULT 0 NOT NULL,
    clicks bigint DEFAULT 0 NOT NULL,
    api_success bigint DEFAULT 0 NOT NULL,
    cancel bigint DEFAULT 0 NOT NULL,
    fail bigint DEFAULT 0 NOT NULL,
    copy_success bigint DEFAULT 0 NOT NULL,
    qr_displayed bigint DEFAULT 0 NOT NULL,
    webview_loaded bigint DEFAULT 0 NOT NULL,
    webview_failed bigint DEFAULT 0 NOT NULL
);

CREATE TABLE operation_entry_versions (
    id uuid NOT NULL,
    entry_id uuid NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    version_number bigint NOT NULL,
    content_digest text NOT NULL,
    config jsonb NOT NULL,
    state text NOT NULL,
    creator_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operation_entry_versions_state_check CHECK ((state = ANY (ARRAY['ready'::text, 'superseded'::text])))
);

CREATE TABLE operation_home_entry_configs (
    school_id uuid NOT NULL,
    revision bigint NOT NULL,
    autoplay boolean NOT NULL,
    interval_seconds smallint NOT NULL,
    edited_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operation_home_entry_configs_interval_seconds_check CHECK (((interval_seconds >= 3) AND (interval_seconds <= 15))),
    CONSTRAINT operation_home_entry_configs_revision_check CHECK ((revision > 0))
);

CREATE TABLE operation_home_entry_items (
    school_id uuid NOT NULL,
    id uuid NOT NULL,
    sort_order integer NOT NULL,
    item jsonb NOT NULL,
    CONSTRAINT operation_home_entry_items_check CHECK (((jsonb_typeof(item) = 'object'::text) AND ((item ->> 'id'::text) = (id)::text))),
    CONSTRAINT operation_home_entry_items_sort_order_check CHECK ((sort_order >= 0))
);

CREATE TABLE operation_home_popup_drafts (
    resource_id uuid NOT NULL,
    image_asset_id uuid,
    configuration jsonb NOT NULL
);

CREATE TABLE operation_home_popup_events (
    event_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    publication bigint NOT NULL,
    school_id uuid NOT NULL,
    attempt_id uuid NOT NULL,
    entry text NOT NULL,
    event_type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operation_home_popup_events_entry_check CHECK ((entry = ANY (ARRAY['auto'::text, 'announcement'::text, 'school_group'::text]))),
    CONSTRAINT operation_home_popup_events_event_type_check CHECK ((event_type = ANY (ARRAY['view'::text, 'action_click'::text, 'close'::text, 'asset_failure'::text]))),
    CONSTRAINT operation_home_popup_events_publication_check CHECK ((publication > 0))
);

CREATE TABLE operation_metric_events (
    event_id uuid NOT NULL,
    resource_id uuid NOT NULL,
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    event_type text NOT NULL,
    display_cycle uuid NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    channel text,
    target_version_id uuid,
    dimensions jsonb DEFAULT '{}'::jsonb NOT NULL,
    placement text NOT NULL,
    attempt_id uuid,
    CONSTRAINT banner_metric_events_event_type_check CHECK ((event_type = ANY (ARRAY['view'::text, 'click'::text]))),
    CONSTRAINT operation_attempt_kind CHECK ((((event_type = 'view'::text) AND (attempt_id IS NULL)) OR ((event_type = 'click'::text) AND (attempt_id IS NOT NULL)))),
    CONSTRAINT operation_metric_events_placement_check CHECK ((placement = ANY (ARRAY['home_banner'::text, 'home_shortcut'::text, 'more_services'::text, 'service_detail'::text])))
);

CREATE TABLE operation_report_snapshots (
    id uuid NOT NULL,
    school_id uuid,
    actor_id uuid NOT NULL,
    report jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:10:00'::interval) NOT NULL
);

CREATE TABLE operation_resource_publications (
    id uuid NOT NULL,
    resource_id uuid NOT NULL,
    school_id uuid,
    actor_id uuid NOT NULL,
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE operation_resources (
    id uuid NOT NULL,
    school_id uuid,
    kind text NOT NULL,
    title text NOT NULL,
    content text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    revision bigint DEFAULT 1 NOT NULL,
    clicks bigint DEFAULT 0 NOT NULL,
    image_ref jsonb,
    action jsonb DEFAULT '{"kind": "none"}'::jsonb NOT NULL,
    popup_strategy text DEFAULT 'daily'::text NOT NULL,
    popup_interval_days integer DEFAULT 1 NOT NULL,
    views bigint DEFAULT 0 NOT NULL,
    deleted_at timestamp with time zone,
    subtitle text DEFAULT ''::text NOT NULL,
    badge text DEFAULT ''::text NOT NULL,
    featured boolean DEFAULT false NOT NULL,
    target_version_id uuid,
    note text,
    category_tag_id uuid,
    popup_style text,
    popup_priority integer DEFAULT 0 NOT NULL,
    popup_alt text DEFAULT ''::text NOT NULL,
    popup_action_label text DEFAULT ''::text NOT NULL,
    popup_publication bigint,
    popup_reminder bigint DEFAULT 1 NOT NULL,
    CONSTRAINT operation_action_boundary CHECK (COALESCE(
CASE kind
    WHEN 'banner'::text THEN ((action ->> 'kind'::text) = ANY (ARRAY['none'::text, 'internal_page'::text]))
    WHEN 'shortcut'::text THEN ((action ->> 'kind'::text) IN ('none','external') OR (action ->> 'kind'::text) = 'internal_page' AND (action ->> 'page'::text) = 'post')
    WHEN 'home_popup'::text THEN ((action ->> 'kind'::text) = ANY (ARRAY['none'::text, 'internal_page'::text]))
    ELSE NULL::boolean
END, false)),
    CONSTRAINT operation_entry_version_boundary CHECK (((target_version_id IS NULL) OR ((kind = 'shortcut'::text) AND ((action ->> 'kind'::text) = 'external'::text)))),
    CONSTRAINT operation_home_popup_shape CHECK (((kind <> 'home_popup'::text) OR ((popup_style IS NOT NULL) AND (popup_style = ANY (ARRAY['text'::text, 'poster'::text, 'qrcode'::text])) AND ((action ->> 'kind'::text) = ANY (ARRAY['none'::text, 'internal_page'::text])) AND (popup_reminder > 0) AND ((popup_publication IS NULL) OR (popup_publication > 0)) AND ((popup_publication IS NOT NULL) OR (NOT active))))),
    CONSTRAINT operation_internal_page CHECK (COALESCE((((action ->> 'kind'::text) <> 'internal_page'::text) OR ((action ->> 'page'::text) = 'post'::text)), false)),
    CONSTRAINT operation_resources_check CHECK (((ends_at IS NULL) OR (starts_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT operation_resources_kind_check CHECK ((kind = ANY (ARRAY['banner'::text, 'shortcut'::text, 'home_popup'::text]))),
    CONSTRAINT operation_resources_popup_interval_days_check CHECK (((popup_interval_days >= 1) AND (popup_interval_days <= 365))),
    CONSTRAINT operation_resources_popup_strategy_check CHECK (((popup_strategy = ANY (ARRAY['always'::text, 'daily'::text, 'interval'::text])) OR ((kind = 'home_popup'::text) AND (popup_strategy = ANY (ARRAY['once'::text, 'manual'::text]))))),
    CONSTRAINT operation_resources_views_check CHECK ((views >= 0)),
    CONSTRAINT operation_service_tag_shortcut CHECK (((kind = 'shortcut'::text) OR (category_tag_id IS NULL)))
);

CREATE TABLE operation_service_tags (
    id uuid NOT NULL,
    name text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    archived boolean DEFAULT false NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    CONSTRAINT operation_service_tags_name_check CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 20)) AND (name = btrim(name)) AND (name <> '其他服务'::text))),
    CONSTRAINT operation_service_tags_revision_check CHECK ((revision >= 0))
);

CREATE TABLE operational_media (
    id uuid NOT NULL,
    school_id uuid,
    owner_id uuid NOT NULL,
    mime_type text NOT NULL,
    size_bytes bigint NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operational_media_check CHECK ((((width)::bigint * height) <= 24000000)),
    CONSTRAINT operational_media_height_check CHECK (((height >= 1) AND (height <= 8192))),
    CONSTRAINT operational_media_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= 5242880))),
    CONSTRAINT operational_media_width_check CHECK (((width >= 1) AND (width <= 8192)))
);

ALTER TABLE ONLY operation_metric_events
    ADD CONSTRAINT banner_metric_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY contact_qr_validations
    ADD CONSTRAINT contact_qr_validations_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY customer_config
    ADD CONSTRAINT customer_config_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY operation_entry_versions
    ADD CONSTRAINT entry_version_identity UNIQUE (entry_id, id);

ALTER TABLE ONLY home_menu_imports
    ADD CONSTRAINT home_menu_imports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY home_menu_settings
    ADD CONSTRAINT home_menu_settings_pkey PRIMARY KEY (school_id);

ALTER TABLE ONLY home_menu_tags
    ADD CONSTRAINT home_menu_tags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operation_action_events
    ADD CONSTRAINT operation_action_events_click_id_stage_key UNIQUE (click_id, stage);

ALTER TABLE ONLY operation_action_events
    ADD CONSTRAINT operation_action_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY operation_config_revisions
    ADD CONSTRAINT operation_config_revisions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operation_daily_metrics
    ADD CONSTRAINT operation_daily_metrics_pkey PRIMARY KEY (school_id, day, resource_id, channel, target_version, dimension_key);

ALTER TABLE ONLY operation_home_entry_configs
    ADD CONSTRAINT operation_home_entry_configs_pkey PRIMARY KEY (school_id);

ALTER TABLE ONLY operation_home_entry_items
    ADD CONSTRAINT operation_home_entry_items_pkey PRIMARY KEY (school_id, id);

ALTER TABLE ONLY operation_home_entry_items
    ADD CONSTRAINT operation_home_entry_items_school_id_sort_order_key UNIQUE (school_id, sort_order);

ALTER TABLE ONLY operation_home_popup_drafts
    ADD CONSTRAINT operation_home_popup_drafts_pkey PRIMARY KEY (resource_id);

ALTER TABLE ONLY operation_home_popup_events
    ADD CONSTRAINT operation_home_popup_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY operation_report_snapshots
    ADD CONSTRAINT operation_report_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operation_resource_publications
    ADD CONSTRAINT operation_resource_publications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT operation_resources_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operation_service_tags
    ADD CONSTRAINT operation_service_tags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operation_entry_versions
    ADD CONSTRAINT operation_target_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operation_entry_versions
    ADD CONSTRAINT operation_target_versions_target_id_version_number_key UNIQUE (entry_id, version_number);

ALTER TABLE ONLY operational_media
    ADD CONSTRAINT operational_media_pkey PRIMARY KEY (id);

ALTER TABLE ONLY operational_media
    ADD CONSTRAINT operational_media_school_id UNIQUE (school_id, id);

CREATE INDEX banner_event_retention ON operation_metric_events USING btree (created_at);

CREATE UNIQUE INDEX home_menu_tags_school_name ON home_menu_tags USING btree (school_id, lower(btrim(name))) WHERE (deleted_at IS NULL);

CREATE INDEX home_menu_tags_school_order ON home_menu_tags USING btree (school_id, sort_order, id) WHERE (deleted_at IS NULL);

CREATE UNIQUE INDEX operation_attempt_once ON operation_metric_events USING btree (account_id, school_id, attempt_id) WHERE (attempt_id IS NOT NULL);

CREATE INDEX operation_home_popup_event_report ON operation_home_popup_events USING btree (resource_id, school_id, publication, entry, event_type);

CREATE INDEX operation_resources_scope ON operation_resources USING btree (school_id, kind, sort_order DESC, id) WHERE (deleted_at IS NULL);

CREATE UNIQUE INDEX operation_service_tags_name ON operation_service_tags USING btree (lower(name));

CREATE UNIQUE INDEX operation_view_once ON operation_metric_events USING btree (account_id, school_id, resource_id, placement, display_cycle) WHERE (event_type = 'view'::text);

CREATE UNIQUE INDEX service_entry_one_ready ON operation_entry_versions USING btree (entry_id) WHERE (state = 'ready'::text);

ALTER TABLE ONLY operation_metric_events
    ADD CONSTRAINT banner_metric_events_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id) DEFERRABLE;

ALTER TABLE ONLY customer_config
    ADD CONSTRAINT customer_config_business_asset_id_fkey FOREIGN KEY (business_asset_id) REFERENCES operational_media(id) DEFERRABLE;

ALTER TABLE ONLY customer_config
    ADD CONSTRAINT customer_config_fallback_asset_id_fkey FOREIGN KEY (fallback_asset_id) REFERENCES operational_media(id) DEFERRABLE;

ALTER TABLE ONLY customer_config
    ADD CONSTRAINT customer_config_join_asset_id_fkey FOREIGN KEY (join_asset_id) REFERENCES operational_media(id) DEFERRABLE;

ALTER TABLE ONLY customer_config
    ADD CONSTRAINT customer_config_service_asset_id_fkey FOREIGN KEY (service_asset_id) REFERENCES operational_media(id) DEFERRABLE;

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT entry_current_version FOREIGN KEY (id, target_version_id) REFERENCES operation_entry_versions(entry_id, id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY operation_entry_versions
    ADD CONSTRAINT entry_version_owner FOREIGN KEY (entry_id) REFERENCES operation_resources(id);

ALTER TABLE ONLY operation_action_events
    ADD CONSTRAINT operation_action_events_click_id_fkey FOREIGN KEY (click_id) REFERENCES operation_metric_events(event_id) ON DELETE CASCADE;

ALTER TABLE ONLY operation_daily_metrics
    ADD CONSTRAINT operation_daily_metrics_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id);

ALTER TABLE ONLY operation_home_entry_items
    ADD CONSTRAINT operation_home_entry_items_school_id_fkey FOREIGN KEY (school_id) REFERENCES operation_home_entry_configs(school_id) ON DELETE CASCADE;

ALTER TABLE ONLY operation_home_popup_drafts
    ADD CONSTRAINT operation_home_popup_drafts_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id);

ALTER TABLE ONLY operation_home_popup_events
    ADD CONSTRAINT operation_home_popup_events_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id);

ALTER TABLE ONLY operation_metric_events
    ADD CONSTRAINT operation_metric_events_target_version_id_fkey FOREIGN KEY (target_version_id) REFERENCES operation_entry_versions(id);

ALTER TABLE ONLY operation_resource_publications
    ADD CONSTRAINT operation_resource_publications_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id) DEFERRABLE;

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT operation_resources_category_tag_id_fkey FOREIGN KEY (category_tag_id) REFERENCES operation_service_tags(id);
