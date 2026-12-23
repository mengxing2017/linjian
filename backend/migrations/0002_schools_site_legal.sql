CREATE TABLE legal_document_catalog (
    id boolean DEFAULT true NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    CONSTRAINT legal_document_catalog_id_check CHECK (id)
);

CREATE TABLE legal_document_revisions (
    kind text NOT NULL,
    revision bigint NOT NULL,
    content text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid NOT NULL
);

CREATE TABLE legal_documents (
    kind text NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    content text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT legal_documents_content_check CHECK (((char_length(content) >= 1) AND (char_length(content) <= 50000))),
    CONSTRAINT legal_documents_kind_check CHECK ((kind = ANY (ARRAY['user_agreement'::text, 'privacy_policy'::text]))),
    CONSTRAINT legal_documents_revision_check CHECK ((revision >= 0))
);

CREATE TABLE school_authorization_guards (
    school_id uuid NOT NULL
);

CREATE TABLE school_member_authorizations (
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    revision bigint NOT NULL,
    updated_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT school_member_authorizations_revision_check CHECK ((revision > 0))
);

CREATE TABLE school_member_permission_overrides (
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    permission_key text NOT NULL,
    effect text NOT NULL,
    updated_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT school_member_permission_overrides_effect_check CHECK ((effect = ANY (ARRAY['allow'::text, 'deny'::text])))
);

CREATE TABLE school_memberships (
    school_id uuid NOT NULL,
    account_id uuid NOT NULL,
    role text NOT NULL,
    CONSTRAINT school_memberships_role_check CHECK ((role = ANY (ARRAY['member'::text, 'operator'::text, 'admin'::text, 'revoked'::text])))
);

CREATE TABLE schools (
    id uuid NOT NULL,
    name text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    config jsonb DEFAULT '{"post_audit_mode": "manual", "comment_audit_mode": "manual"}'::jsonb NOT NULL,
    revision bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    short_name text DEFAULT ''::text NOT NULL,
    province text DEFAULT ''::text NOT NULL,
    city text DEFAULT ''::text NOT NULL,
    area text DEFAULT ''::text NOT NULL,
    latitude numeric(9,6) NOT NULL,
    longitude numeric(9,6) NOT NULL,
    logo_asset_id uuid,
    header_bg_asset_id uuid,
    theme_primary text DEFAULT '#6A5AF9'::text NOT NULL,
    theme_secondary text DEFAULT '#8F6BFF'::text NOT NULL,
    theme_text_color text DEFAULT '#FFFFFF'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT school_coordinates_pair CHECK (((latitude IS NULL) = (longitude IS NULL))),
    CONSTRAINT school_name_length CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 100))),
    CONSTRAINT schools_area_check CHECK ((length(area) <= 100)),
    CONSTRAINT schools_city_check CHECK ((length(city) <= 100)),
    CONSTRAINT schools_latitude_check CHECK (((latitude >= ('-90'::integer)::numeric) AND (latitude <= (90)::numeric))),
    CONSTRAINT schools_longitude_check CHECK (((longitude >= ('-180'::integer)::numeric) AND (longitude <= (180)::numeric))),
    CONSTRAINT schools_province_check CHECK ((length(province) <= 100)),
    CONSTRAINT schools_short_name_check CHECK ((length(short_name) <= 50)),
    CONSTRAINT schools_theme_primary_check CHECK ((theme_primary ~ '^#[0-9A-F]{6}$'::text)),
    CONSTRAINT schools_theme_secondary_check CHECK ((theme_secondary ~ '^#[0-9A-F]{6}$'::text)),
    CONSTRAINT schools_theme_text_color_check CHECK ((theme_text_color ~ '^#[0-9A-F]{6}$'::text))
);

CREATE TABLE site_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    singleton boolean DEFAULT true NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    site_name text,
    title_subtitle text,
    login_intro text,
    icp_number text,
    police_number text,
    police_url text,
    copyright_owner text,
    copyright_start_year integer,
    copyright_end_mode text,
    copyright_end_year integer,
    copyright_notice text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    logo_asset_id uuid,
    miniapp_login_background_asset_id uuid,
    CONSTRAINT site_settings_check CHECK (((police_number IS NULL) = (police_url IS NULL))),
    CONSTRAINT site_settings_check1 CHECK ((((copyright_owner IS NULL) AND (copyright_start_year IS NULL) AND (copyright_end_mode IS NULL) AND (copyright_end_year IS NULL) AND (copyright_notice IS NULL)) OR ((copyright_owner IS NOT NULL) AND (copyright_start_year IS NOT NULL) AND (copyright_end_mode IS NOT NULL)))),
    CONSTRAINT site_settings_check2 CHECK (((copyright_end_mode IS DISTINCT FROM 'fixed'::text) OR (copyright_end_year IS NOT NULL))),
    CONSTRAINT site_settings_check3 CHECK (((copyright_end_mode IS DISTINCT FROM 'auto'::text) OR (copyright_end_year IS NULL))),
    CONSTRAINT site_settings_check4 CHECK (((copyright_end_year IS NULL) OR (copyright_start_year IS NULL) OR (copyright_end_year >= copyright_start_year))),
    CONSTRAINT site_settings_copyright_end_mode_check CHECK ((copyright_end_mode = ANY (ARRAY['auto'::text, 'fixed'::text]))),
    CONSTRAINT site_settings_copyright_end_year_check CHECK (((copyright_end_year IS NULL) OR ((copyright_end_year >= 1900) AND (copyright_end_year <= 9999)))),
    CONSTRAINT site_settings_copyright_notice_check CHECK (((copyright_notice IS NULL) OR ((char_length(btrim(copyright_notice)) >= 1) AND (char_length(btrim(copyright_notice)) <= 200)))),
    CONSTRAINT site_settings_copyright_owner_check CHECK (((copyright_owner IS NULL) OR ((char_length(btrim(copyright_owner)) >= 1) AND (char_length(btrim(copyright_owner)) <= 100)))),
    CONSTRAINT site_settings_copyright_start_year_check CHECK (((copyright_start_year IS NULL) OR ((copyright_start_year >= 1900) AND (copyright_start_year <= 9999)))),
    CONSTRAINT site_settings_icp_number_check CHECK (((icp_number IS NULL) OR ((char_length(btrim(icp_number)) >= 1) AND (char_length(btrim(icp_number)) <= 64)))),
    CONSTRAINT site_settings_login_intro_check CHECK (((login_intro IS NULL) OR ((char_length(btrim(login_intro)) >= 1) AND (char_length(btrim(login_intro)) <= 100)))),
    CONSTRAINT site_settings_police_number_check CHECK (((police_number IS NULL) OR ((char_length(btrim(police_number)) >= 1) AND (char_length(btrim(police_number)) <= 64)))),
    CONSTRAINT site_settings_police_url_check CHECK (((police_url IS NULL) OR ((char_length(police_url) >= 1) AND (char_length(police_url) <= 2048) AND (police_url ~~ 'https://%'::text)))),
    CONSTRAINT site_settings_revision_check CHECK ((revision >= 0)),
    CONSTRAINT site_settings_singleton_check CHECK (singleton),
    CONSTRAINT site_settings_site_name_check CHECK (((site_name IS NULL) OR ((char_length(btrim(site_name)) >= 1) AND (char_length(btrim(site_name)) <= 30)))),
    CONSTRAINT site_settings_title_subtitle_check CHECK (((title_subtitle IS NULL) OR ((char_length(btrim(title_subtitle)) >= 1) AND (char_length(btrim(title_subtitle)) <= 40))))
);

ALTER TABLE ONLY legal_document_catalog
    ADD CONSTRAINT legal_document_catalog_pkey PRIMARY KEY (id);

ALTER TABLE ONLY legal_document_revisions
    ADD CONSTRAINT legal_document_revisions_pkey PRIMARY KEY (kind, revision);

ALTER TABLE ONLY legal_documents
    ADD CONSTRAINT legal_documents_pkey PRIMARY KEY (kind);

ALTER TABLE ONLY school_authorization_guards
    ADD CONSTRAINT school_authorization_guards_pkey PRIMARY KEY (school_id);

ALTER TABLE ONLY school_member_authorizations
    ADD CONSTRAINT school_member_authorizations_pkey PRIMARY KEY (school_id, account_id);

ALTER TABLE ONLY school_member_permission_overrides
    ADD CONSTRAINT school_member_permission_overrides_pkey PRIMARY KEY (school_id, account_id, permission_key);

ALTER TABLE ONLY school_memberships
    ADD CONSTRAINT school_memberships_pkey PRIMARY KEY (school_id, account_id);

ALTER TABLE ONLY schools
    ADD CONSTRAINT schools_pkey PRIMARY KEY (id);

ALTER TABLE ONLY site_settings
    ADD CONSTRAINT site_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY site_settings
    ADD CONSTRAINT site_settings_singleton_key UNIQUE (singleton);

CREATE INDEX schools_status_region ON schools USING btree (active, province, city, area, name, id);

ALTER TABLE ONLY legal_document_revisions
    ADD CONSTRAINT legal_document_revisions_kind_fkey FOREIGN KEY (kind) REFERENCES legal_documents(kind);

ALTER TABLE ONLY school_authorization_guards
    ADD CONSTRAINT school_authorization_guards_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY school_member_authorizations
    ADD CONSTRAINT school_member_authorizations_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY school_member_permission_overrides
    ADD CONSTRAINT school_member_permission_overrides_school_id_account_id_fkey FOREIGN KEY (school_id, account_id) REFERENCES school_member_authorizations(school_id, account_id);

ALTER TABLE ONLY school_memberships
    ADD CONSTRAINT school_memberships_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;
