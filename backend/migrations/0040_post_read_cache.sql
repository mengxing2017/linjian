CREATE TABLE post_read_versions (
    school_id uuid PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
    version uuid NOT NULL
);

CREATE FUNCTION linjian_bump_post_read_version(scope uuid) RETURNS void LANGUAGE sql AS $$
    INSERT INTO post_read_versions(school_id,version)
    SELECT id,gen_random_uuid() FROM schools WHERE id=scope
    ON CONFLICT(school_id) DO UPDATE SET version=EXCLUDED.version;
$$;

CREATE FUNCTION linjian_invalidate_post_read() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM linjian_bump_post_read_version(OLD.school_id);
    END IF;
    IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.school_id <> OLD.school_id) THEN
        PERFORM linjian_bump_post_read_version(NEW.school_id);
    END IF;
    RETURN NULL;
END $$;

CREATE TRIGGER post_read_version_insert_delete
AFTER INSERT OR DELETE ON posts FOR EACH ROW
EXECUTE FUNCTION linjian_invalidate_post_read();

CREATE TRIGGER post_read_version_change
AFTER UPDATE ON posts FOR EACH ROW
WHEN ((OLD.school_id,OLD.id,OLD.author_id,OLD.title,OLD.content,OLD.tags,OLD.audit_status,
       OLD.visibility,OLD.audience,OLD.admin_author_only,OLD.revision,OLD.is_top,OLD.sort_order,
       OLD.display_published_at,OLD.created_via,OLD.image_digest)
      IS DISTINCT FROM
      (NEW.school_id,NEW.id,NEW.author_id,NEW.title,NEW.content,NEW.tags,NEW.audit_status,
       NEW.visibility,NEW.audience,NEW.admin_author_only,NEW.revision,NEW.is_top,NEW.sort_order,
       NEW.display_published_at,NEW.created_via,NEW.image_digest))
EXECUTE FUNCTION linjian_invalidate_post_read();

CREATE TRIGGER post_read_version_images
AFTER INSERT OR UPDATE OR DELETE ON post_images FOR EACH ROW
EXECUTE FUNCTION linjian_invalidate_post_read();

CREATE INDEX post_read_seed_publication ON posts(school_id,display_published_at)
WHERE created_via='seed' AND audience='public' AND audit_status='approved'
  AND visibility='visible' AND NOT admin_author_only;
