CREATE TABLE operation_service_tags (
    id uuid PRIMARY KEY,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 20 AND name = btrim(name) AND name <> '其他服务'),
    sort_order integer NOT NULL DEFAULT 0,
    archived boolean NOT NULL DEFAULT false,
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

CREATE UNIQUE INDEX operation_service_tags_name ON operation_service_tags (lower(name));

ALTER TABLE operation_resources
    ADD COLUMN category_tag_id uuid REFERENCES operation_service_tags(id),
    ADD CONSTRAINT operation_service_tag_shortcut CHECK (kind = 'shortcut' OR category_tag_id IS NULL);
