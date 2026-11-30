CREATE TABLE site_logo_variants (
    hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64}$'),
    variant text NOT NULL CHECK (variant IN ('miniapp', 'web', 'web-large')),
    width integer NOT NULL,
    bytes bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    last_published_at timestamptz,
    PRIMARY KEY (hash, variant),
    CHECK ((variant = 'miniapp' AND width = 128 AND octet_length(bytes) BETWEEN 1 AND 32768)
        OR (variant = 'web' AND width = 256 AND octet_length(bytes) BETWEEN 1 AND 2097152)
        OR (variant = 'web-large' AND width = 512 AND octet_length(bytes) BETWEEN 1 AND 2097152))
);

CREATE TABLE site_logo_preparations (
    asset_id uuid PRIMARY KEY REFERENCES file_assets(id) ON DELETE CASCADE,
    source_hash text NOT NULL,
    transformer_version integer NOT NULL CHECK (transformer_version = 1),
    miniapp_hash text NOT NULL,
    web_hash text NOT NULL,
    large_hash text NOT NULL,
    miniapp_variant text NOT NULL DEFAULT 'miniapp' CHECK (miniapp_variant = 'miniapp'),
    web_variant text NOT NULL DEFAULT 'web' CHECK (web_variant = 'web'),
    large_variant text NOT NULL DEFAULT 'web-large' CHECK (large_variant = 'web-large'),
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (miniapp_hash, miniapp_variant) REFERENCES site_logo_variants(hash, variant),
    FOREIGN KEY (web_hash, web_variant) REFERENCES site_logo_variants(hash, variant),
    FOREIGN KEY (large_hash, large_variant) REFERENCES site_logo_variants(hash, variant)
);

CREATE INDEX site_logo_variants_cleanup ON site_logo_variants (created_at, last_published_at);
