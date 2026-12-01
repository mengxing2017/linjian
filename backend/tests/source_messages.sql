DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='forum_outbox'::regclass AND conname='forum_received_receipt') THEN RAISE EXCEPTION 'missing receipt constraint'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace=current_schema()::regnamespace AND proname='forum_finalize_prepared_source' AND pronargs=5) THEN RAISE EXCEPTION 'missing complete-message finalizer'; END IF;
END $$;
