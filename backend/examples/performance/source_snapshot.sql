SELECT jsonb_build_object(
    'fixture_id',(SELECT id FROM linjian_perf_fixture),
    'sampled_at',clock_timestamp(),
    'post_id',post.id,'school_id',post.school_id,
    'revision',post.revision,'content_revision',post.content_revision,
    'audit_status',post.audit_status,'visibility',post.visibility,
    'snapshot_id',post.approved_snapshot_id,
    'bindings',(SELECT count(*) FROM school_source_bindings WHERE school_id=post.school_id AND active),
    'events',(
        SELECT coalesce(jsonb_agg(jsonb_build_object(
            'event_id',event.id,'sequence',event.sequence,'snapshot_id',event.publication_snapshot_id,
            'state',event.delivery_state,'body_sha256',event.body_sha256,'attempts',event.attempts,
            'receipt_id',event.receipt_id,'receipt_status',event.receipt_status,
            'blocked_reason',event.blocked_reason,'created_at',event.created_at
        )),'[]') FROM forum_outbox event WHERE event.post_id=post.id
    )
)
FROM posts post WHERE post.id=$1
