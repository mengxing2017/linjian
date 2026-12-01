CREATE TABLE file_asset_leases (
    asset_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    draft_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT file_asset_leases_pkey PRIMARY KEY (asset_id, owner_id, draft_id)
);

CREATE INDEX file_lease_expiry ON file_asset_leases USING btree (expires_at, asset_id);

CREATE TABLE file_asset_references (
    asset_id uuid NOT NULL,
    object_type text NOT NULL,
    object_id uuid NOT NULL,
    CONSTRAINT file_asset_references_pkey PRIMARY KEY (asset_id, object_type, object_id)
);

CREATE INDEX file_asset_references_object ON file_asset_references USING btree (object_type, object_id, asset_id);

CREATE TABLE file_assets (
    id uuid NOT NULL,
    school_id uuid,
    owner_id uuid NOT NULL,
    purpose text NOT NULL,
    store_id uuid NOT NULL,
    mime_type text NOT NULL,
    size_bytes bigint NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    sha256 text NOT NULL,
    state text NOT NULL,
    idempotency_key uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    retry_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    ever_bound boolean DEFAULT false NOT NULL,
    gc_after timestamp with time zone,
    artwork_permission text,
    upload_sha256 text NOT NULL,
    processing_version text,
    CONSTRAINT file_assets_artwork_permission_check CHECK ((artwork_permission = ANY (ARRAY['resource.school.write'::text, 'school.profile.update'::text, 'operation.qrcode.create'::text, 'operation.qrcode.update'::text, 'operation.banner.create'::text, 'operation.banner.update'::text]))),
    CONSTRAINT file_assets_check CHECK ((((width)::bigint * height) <= 24000000)),
    CONSTRAINT file_assets_check1 CHECK (((purpose = ANY (ARRAY['avatar'::text, 'operation_artwork'::text])) OR (school_id IS NOT NULL))),
    CONSTRAINT file_assets_check2 CHECK (((purpose <> 'avatar'::text) OR (school_id IS NULL))),
    CONSTRAINT file_assets_height_check CHECK (((height >= 1) AND (height <= 8192))),
    CONSTRAINT file_assets_image_processing_check CHECK ((((purpose <> ALL (ARRAY['post_image'::text, 'feedback_evidence'::text])) AND (processing_version IS NULL)) OR ((purpose = 'post_image'::text) AND (processing_version IS NOT NULL) AND (processing_version = 'post_jpeg_v1'::text) AND (mime_type = 'image/jpeg'::text) AND ((size_bytes >= 1) AND (size_bytes <= 1048576))) OR ((purpose = 'feedback_evidence'::text) AND ((processing_version IS NULL) OR ((processing_version = 'feedback_jpeg_v1'::text) AND (mime_type = 'image/jpeg'::text) AND ((size_bytes >= 1) AND (size_bytes <= 1048576))))))),
    CONSTRAINT file_assets_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/gif'::text, 'image/webp'::text]))),
    CONSTRAINT file_assets_purpose_check CHECK ((purpose = ANY (ARRAY['post_image'::text, 'feedback_evidence'::text, 'operation_artwork'::text, 'avatar'::text]))),
    CONSTRAINT file_assets_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT file_assets_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= 5242880))),
    CONSTRAINT file_assets_state_check CHECK ((state = ANY (ARRAY['uploading'::text, 'ready'::text, 'pending_delete'::text, 'deleted'::text]))),
    CONSTRAINT file_assets_upload_sha256_check CHECK ((upload_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT file_assets_width_check CHECK (((width >= 1) AND (width <= 8192))),
    CONSTRAINT file_assets_pkey PRIMARY KEY (id),
    CONSTRAINT file_assets_school_purpose_key UNIQUE (school_id, id, purpose)
);

CREATE INDEX file_cleanup ON file_assets USING btree (state, expires_at, retry_at);

CREATE INDEX file_gc_due ON file_assets USING btree (store_id, gc_after, id) WHERE (state = ANY (ARRAY['ready'::text, 'uploading'::text]));

CREATE INDEX file_gc_retry ON file_assets USING btree (store_id, retry_at, id) WHERE (state = 'pending_delete'::text);

CREATE UNIQUE INDEX file_upload_idempotency ON file_assets USING btree (owner_id, COALESCE(school_id, '00000000-0000-0000-0000-000000000000'::uuid), purpose, idempotency_key);

CREATE TABLE media_assets (
    id uuid NOT NULL,
    school_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    mime_type text NOT NULL,
    size_bytes bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_assets_pkey PRIMARY KEY (id)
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
    CONSTRAINT operational_media_width_check CHECK (((width >= 1) AND (width <= 8192))),
    CONSTRAINT operational_media_pkey PRIMARY KEY (id),
    CONSTRAINT operational_media_school_id UNIQUE (school_id, id)
);

CREATE TABLE product_previews (
    id uuid NOT NULL,
    actor_id uuid NOT NULL,
    school_id uuid,
    kind text NOT NULL,
    payload jsonb NOT NULL,
    dependencies jsonb DEFAULT '{}'::jsonb NOT NULL,
    digest text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:15:00'::interval) NOT NULL,
    result jsonb,
    confirmed_at timestamp with time zone,
    CONSTRAINT product_previews_check CHECK (((result IS NULL) = (confirmed_at IS NULL))),
    CONSTRAINT product_previews_pkey PRIMARY KEY (id)
);

CREATE INDEX product_preview_expiry ON product_previews USING btree (expires_at, id);

CREATE INDEX product_previews_expiry ON product_previews USING btree (expires_at) WHERE (result IS NULL);

CREATE TABLE site_logo_variants (
    hash text NOT NULL,
    variant text NOT NULL,
    width integer NOT NULL,
    bytes bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    last_published_at timestamp with time zone,
    CONSTRAINT site_logo_variants_check CHECK ((((variant = 'miniapp'::text) AND (width = 128) AND ((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 32768))) OR ((variant = 'web'::text) AND (width = 256) AND ((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 2097152))) OR ((variant = 'web-large'::text) AND (width = 512) AND ((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 2097152))))),
    CONSTRAINT site_logo_variants_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT site_logo_variants_variant_check CHECK ((variant = ANY (ARRAY['miniapp'::text, 'web'::text, 'web-large'::text]))),
    CONSTRAINT site_logo_variants_pkey PRIMARY KEY (hash, variant)
);

CREATE INDEX site_logo_variants_cleanup ON site_logo_variants USING btree (created_at, last_published_at);

CREATE TABLE site_logo_preparations (
    asset_id uuid NOT NULL,
    source_hash text NOT NULL,
    transformer_version integer NOT NULL,
    miniapp_hash text NOT NULL,
    web_hash text NOT NULL,
    large_hash text NOT NULL,
    miniapp_variant text DEFAULT 'miniapp'::text NOT NULL,
    web_variant text DEFAULT 'web'::text NOT NULL,
    large_variant text DEFAULT 'web-large'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT site_logo_preparations_large_variant_check CHECK ((large_variant = 'web-large'::text)),
    CONSTRAINT site_logo_preparations_miniapp_variant_check CHECK ((miniapp_variant = 'miniapp'::text)),
    CONSTRAINT site_logo_preparations_transformer_version_check CHECK ((transformer_version = 1)),
    CONSTRAINT site_logo_preparations_web_variant_check CHECK ((web_variant = 'web'::text)),
    CONSTRAINT site_logo_preparations_pkey PRIMARY KEY (asset_id)
);

CREATE TABLE contact_qr_validations (
    asset_id uuid NOT NULL,
    source_hash text NOT NULL,
    policy_version integer NOT NULL,
    validated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contact_qr_validations_policy_version_check CHECK ((policy_version = 1)),
    CONSTRAINT contact_qr_validations_pkey PRIMARY KEY (asset_id)
);
