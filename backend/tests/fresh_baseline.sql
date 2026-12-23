DO $$
BEGIN
 IF (SELECT count(*) FROM application_metadata WHERE singleton AND application='linjian' AND schema_generation=2) <> 1 THEN RAISE EXCEPTION 'missing application metadata'; END IF;
 IF (SELECT count(*) FROM site_settings WHERE singleton AND revision=0) <> 1 THEN RAISE EXCEPTION 'missing site defaults'; END IF;
 IF (SELECT count(*) FROM miniapp_registration_settings WHERE id=1 AND nickname_prefix='用户' AND revision=0) <> 1 THEN RAISE EXCEPTION 'missing registration defaults'; END IF;
 IF (SELECT count(*) FROM source_active_configuration WHERE singleton AND connection_id IS NULL) <> 1 THEN RAISE EXCEPTION 'missing source defaults'; END IF;
 IF (SELECT count(*) FROM legal_document_catalog WHERE id AND revision=0) <> 1 THEN RAISE EXCEPTION 'missing legal catalog defaults'; END IF;
 IF (SELECT count(*) FROM legal_documents WHERE kind IN ('user_agreement','privacy_policy') AND revision=0 AND content IS NULL) <> 2 THEN RAISE EXCEPTION 'missing legal document defaults'; END IF;
 IF (SELECT count(*) FROM statistics_coverage WHERE family IN ('content','registration') AND start_at='1970-01-01T00:00:00Z' AND end_at IS NULL AND status='complete' AND reason='fresh_database') <> 2 THEN RAISE EXCEPTION 'invalid fresh database coverage'; END IF;
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND NOT convalidated) THEN RAISE EXCEPTION 'unvalidated baseline constraint'; END IF;
 IF EXISTS(SELECT 1 FROM accounts) OR EXISTS(SELECT 1 FROM schools) OR EXISTS(SELECT 1 FROM posts) OR EXISTS(SELECT 1 FROM forum_outbox) THEN RAISE EXCEPTION 'unexpected business seed data'; END IF;
 IF to_regclass('platform_cache') IS NOT NULL OR to_regclass('operation_entry_reviews') IS NOT NULL OR to_regclass('legacy_public_id') IS NOT NULL OR to_regclass('legacy_aliases') IS NOT NULL OR to_regclass('legacy_id_map') IS NOT NULL OR to_regclass('media_access_tokens') IS NOT NULL THEN RAISE EXCEPTION 'retired compatibility structures still exist'; END IF;
END $$;

DO $$
DECLARE resource_kind text; page text;
BEGIN
 IF to_regclass('school_resources') IS NOT NULL OR to_regclass('resource_publications') IS NOT NULL THEN
  RAISE EXCEPTION 'retired resource tables still exist';
 END IF;
 IF to_regclass('marketing_events') IS NOT NULL OR to_regclass('school_marketing_settings') IS NOT NULL OR to_regclass('marketing_slots') IS NOT NULL THEN
  RAISE EXCEPTION 'retired marketing tables still exist';
 END IF;
 IF to_regclass('operation_resources') IS NULL OR to_regclass('operation_resource_publications') IS NULL THEN
  RAISE EXCEPTION 'missing operation resource tables';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(forum_permission_catalog()) permission WHERE permission->>'key' LIKE 'resource.school.%') THEN
  RAISE EXCEPTION 'retired resource permissions still exist';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(forum_permission_catalog()) permission WHERE permission->>'key' LIKE 'operation.marketing.%') THEN
  RAISE EXCEPTION 'retired marketing permissions still exist';
 END IF;
 FOR resource_kind IN SELECT unnest(ARRAY['service','legal','tag','blocked_word']) LOOP
  BEGIN
   INSERT INTO operation_resources(id,kind,title) VALUES(gen_random_uuid(),resource_kind,'invalid');
   RAISE EXCEPTION 'retired kind accepted: %', resource_kind;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
 END LOOP;
 FOR page IN SELECT unnest(ARRAY['feed','resources','legal']) LOOP
  BEGIN
   INSERT INTO operation_resources(id,kind,title,action) VALUES(gen_random_uuid(),'banner','invalid',jsonb_build_object('kind','internal_page','page',page));
   RAISE EXCEPTION 'retired page accepted: %', page;
  EXCEPTION WHEN check_violation THEN NULL;
  END;
 END LOOP;
END $$;
