DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='forum_outbox'::regclass AND conname='forum_received_receipt') THEN RAISE EXCEPTION 'missing receipt constraint'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace=current_schema()::regnamespace AND proname='forum_finalize_prepared_source' AND pronargs=5) THEN RAISE EXCEPTION 'missing complete-message finalizer'; END IF;
 BEGIN
  INSERT INTO forum_message_advertisement_snapshots(event_id,school_id,result,base_length,final_length,composition_version)
  VALUES(gen_random_uuid(),gen_random_uuid(),'no_approved_advertisement',20,20,'summary-20-ad-tail-v1');
  RAISE EXCEPTION 'retired message composition accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
