-- Account results survive school changes; existing school API semantics stay unchanged.
ALTER TABLE notifications ADD COLUMN scope text NOT NULL DEFAULT 'school';
ALTER TABLE notifications ADD COLUMN payload jsonb;
ALTER TABLE notifications ALTER COLUMN school_id DROP NOT NULL;
ALTER TABLE notifications ADD CONSTRAINT notifications_scope_check CHECK (
    (scope='school' AND school_id IS NOT NULL AND payload IS NULL)
    OR (scope='account' AND school_id IS NULL AND kind='school_change_result'
        AND object_id IS NOT NULL AND payload IS NOT NULL
        AND jsonb_typeof(payload)='object')
);
CREATE UNIQUE INDEX notifications_school_change_result_unique ON notifications(account_id,kind,object_id)
    WHERE scope='account' AND kind='school_change_result';
CREATE INDEX notifications_account_order ON notifications(account_id,created_at DESC,id DESC);
CREATE INDEX notifications_account_unread ON notifications(account_id,scope) WHERE read_at IS NULL;
-- Only retained, non-sensitive historical facts are backfilled, already read.
INSERT INTO notifications(id,account_id,scope,kind,object_id,created_at,read_at,payload)
SELECT gen_random_uuid(),r.account_id,'account','school_change_result',r.id,r.closed_at,r.closed_at,
    jsonb_build_object('version',1,'request_id',r.id,'status',r.status,
        'reason_code',CASE WHEN r.result_reason_code IN ('review_timeout','review_rejected','verified_target_school','school_changed','account_closed','binding_or_account_changed') THEN r.result_reason_code ELSE 'application_processed' END,
        'to_school_id',r.to_school_id,'to_school_name',s.name,'closed_at',r.closed_at)
FROM miniapp_school_change_requests r JOIN schools s ON s.id=r.to_school_id
JOIN accounts a ON a.id=r.account_id
WHERE r.status IN ('approved','rejected','invalidated') AND r.closed_at IS NOT NULL
    AND r.personal_data_purged_at IS NULL
    AND r.closed_at+r.personal_retention_seconds*interval '1 second'>now()
    AND a.lifecycle_state='active'
ON CONFLICT DO NOTHING;
