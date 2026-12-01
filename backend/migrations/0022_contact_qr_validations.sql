CREATE TABLE contact_qr_validations (
    asset_id uuid PRIMARY KEY REFERENCES file_assets(id) ON DELETE CASCADE,
    source_hash text NOT NULL,
    policy_version integer NOT NULL CHECK (policy_version = 1),
    validated_at timestamptz NOT NULL DEFAULT now()
);
