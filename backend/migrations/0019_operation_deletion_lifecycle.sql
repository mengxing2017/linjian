-- Repair live relationships only; immutable publications remain historical evidence.
DO $$
DECLARE affected uuid[] := '{}'; removed uuid[]; repaired uuid[]; changed bigint;
BEGIN
 WITH gone AS (
  DELETE FROM school_shortcut_overrides o USING operation_resources r
  WHERE r.id=o.resource_id AND r.deleted_at IS NOT NULL RETURNING o.school_id
 ) SELECT coalesce(array_agg(DISTINCT school_id),'{}') INTO removed FROM gone;
 affected := affected || removed;

 WITH fixed AS (
  UPDATE school_shortcut_overrides o
  SET presentation=jsonb_set(o.presentation,'{category_id}','null'::jsonb),revision=o.revision+1
  WHERE o.presentation->>'category_id' IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM operation_service_categories c
   WHERE c.id::text=o.presentation->>'category_id' AND (c.school_id IS NULL OR c.school_id=o.school_id)
  ) RETURNING o.school_id
 ) SELECT coalesce(array_agg(DISTINCT school_id),'{}') INTO repaired FROM fixed;
 affected := affected || repaired;

 UPDATE operation_resources SET category_id=NULL,revision=revision+1
 WHERE deleted_at IS NOT NULL AND category_id IS NOT NULL;
 GET DIAGNOSTICS changed = ROW_COUNT;
 IF changed>0 OR cardinality(affected)>0 THEN
  INSERT INTO operation_config_revisions(id,revision) VALUES('00000000-0000-0000-0000-000000000000',2)
  ON CONFLICT(id) DO UPDATE SET revision=operation_config_revisions.revision+1;
 END IF;
 INSERT INTO operation_config_revisions(id,revision)
 SELECT DISTINCT id,2 FROM unnest(affected) id
 ON CONFLICT(id) DO UPDATE SET revision=operation_config_revisions.revision+1;
END $$;

-- JSON category links have the same referential lifetime as regular foreign keys.
-- Holding a category KEY SHARE lock closes insert-versus-delete races even for
-- maintenance/import callers that do not use the service configuration token lock.
CREATE FUNCTION linjian_shortcut_override_links() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM operation_resources r WHERE r.id=NEW.resource_id AND r.kind='shortcut'
  AND r.school_id IS NULL AND r.deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'override requires a live platform shortcut' USING ERRCODE='23503',CONSTRAINT='shortcut_override_live_resource';
 END IF;
 IF NEW.presentation->>'category_id' IS NOT NULL THEN
  PERFORM 1 FROM operation_service_categories c WHERE c.id::text=NEW.presentation->>'category_id'
   AND (c.school_id IS NULL OR c.school_id=NEW.school_id) FOR KEY SHARE;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'override category is unavailable' USING ERRCODE='23503',CONSTRAINT='shortcut_override_category';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER shortcut_override_links BEFORE INSERT OR UPDATE ON school_shortcut_overrides
FOR EACH ROW EXECUTE FUNCTION linjian_shortcut_override_links();

CREATE FUNCTION linjian_category_override_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM school_shortcut_overrides o JOIN operation_resources r ON r.id=o.resource_id
  WHERE o.presentation->>'category_id'=OLD.id::text AND r.deleted_at IS NULL) THEN
  RAISE EXCEPTION 'category is referenced by a school shortcut override' USING ERRCODE='23503',CONSTRAINT='shortcut_override_category';
 END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER category_override_delete_guard BEFORE DELETE ON operation_service_categories
FOR EACH ROW EXECUTE FUNCTION linjian_category_override_delete_guard();
