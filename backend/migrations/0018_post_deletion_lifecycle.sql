-- A deleted post owns no live comments or current interaction relationships.
-- Preserve comment identities/reply anchors and immutable publication evidence.
UPDATE comments c SET deleted=true,revision=c.revision+1
FROM posts p WHERE p.school_id=c.school_id AND p.id=c.post_id
AND p.visibility='deleted' AND NOT c.deleted;
DELETE FROM post_reactions r USING posts p
WHERE p.school_id=r.school_id AND p.id=r.post_id AND p.visibility='deleted';

CREATE FUNCTION linjian_delete_post_dependents() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE comments SET deleted=true,revision=revision+1
 WHERE school_id=NEW.school_id AND post_id=NEW.id AND NOT deleted;
 DELETE FROM post_reactions WHERE school_id=NEW.school_id AND post_id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER post_delete_dependents AFTER UPDATE OF visibility ON posts
FOR EACH ROW WHEN (OLD.visibility IS DISTINCT FROM NEW.visibility AND NEW.visibility='deleted')
EXECUTE FUNCTION linjian_delete_post_dependents();

-- Share-lock the parent against deletion. Application mutations acquire this lock
-- before the comment row; direct SQL cannot commit live children of a deleted post.
CREATE FUNCTION linjian_live_post_dependent() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_visibility text;
BEGIN
 IF TG_TABLE_NAME='comments' AND (to_jsonb(NEW)->>'deleted')::boolean THEN
  RETURN NEW;
 END IF;
 SELECT visibility INTO parent_visibility FROM posts
 WHERE school_id=NEW.school_id AND id=NEW.post_id FOR SHARE;
 IF parent_visibility IS NULL OR parent_visibility='deleted' THEN
  RAISE EXCEPTION 'Deleted post cannot have live dependents'
   USING ERRCODE='23514',CONSTRAINT='live_post_dependent';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER comment_live_post BEFORE INSERT OR UPDATE ON comments
FOR EACH ROW EXECUTE FUNCTION linjian_live_post_dependent();
CREATE TRIGGER reaction_live_post BEFORE INSERT OR UPDATE ON post_reactions
FOR EACH ROW EXECUTE FUNCTION linjian_live_post_dependent();
