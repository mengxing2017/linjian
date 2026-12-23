DROP TRIGGER post_read_version_insert_delete ON posts;
CREATE CONSTRAINT TRIGGER post_read_version_insert_delete
AFTER INSERT OR DELETE ON posts
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION linjian_invalidate_post_read();

DROP TRIGGER post_read_version_change ON posts;
CREATE CONSTRAINT TRIGGER post_read_version_change
AFTER UPDATE ON posts
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN ((OLD.school_id,OLD.id,OLD.author_id,OLD.title,OLD.content,OLD.tags,OLD.audit_status,
       OLD.visibility,OLD.audience,OLD.admin_author_only,OLD.revision,OLD.is_top,OLD.sort_order,
       OLD.display_published_at,OLD.created_via,OLD.image_digest)
      IS DISTINCT FROM
      (NEW.school_id,NEW.id,NEW.author_id,NEW.title,NEW.content,NEW.tags,NEW.audit_status,
       NEW.visibility,NEW.audience,NEW.admin_author_only,NEW.revision,NEW.is_top,NEW.sort_order,
       NEW.display_published_at,NEW.created_via,NEW.image_digest))
EXECUTE FUNCTION linjian_invalidate_post_read();

DROP TRIGGER post_read_version_images ON post_images;
CREATE CONSTRAINT TRIGGER post_read_version_images
AFTER INSERT OR UPDATE OR DELETE ON post_images
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION linjian_invalidate_post_read();
