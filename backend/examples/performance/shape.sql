SELECT jsonb_build_object(
    'schema_version',2,
    'profile','synthetic-deterministic-v2',
    'seed','linjian-perf-v2',
    'roots',(SELECT count(*) FROM comments WHERE parent_id IS NULL),
    'replies',(SELECT count(*) FROM comments WHERE parent_id IS NOT NULL),
    'nested_replies',(SELECT count(*) FROM comments WHERE parent_id IS NOT NULL AND parent_id<>root_id),
    'invalid_reply_edges',(
        SELECT count(*) FROM comments child
        LEFT JOIN comments parent ON parent.id=child.parent_id
        LEFT JOIN comments root ON root.id=child.root_id
        WHERE root.id IS NULL OR root.parent_id IS NOT NULL OR root.root_id<>root.id
           OR root.school_id<>child.school_id OR root.post_id<>child.post_id
           OR (child.parent_id IS NULL AND child.root_id<>child.id)
           OR (child.parent_id IS NOT NULL AND (parent.id IS NULL OR parent.root_id<>child.root_id
               OR parent.school_id<>child.school_id OR parent.post_id<>child.post_id))
    ),
    'cross_author_replies',(SELECT count(*) FROM comments child JOIN comments parent ON parent.id=child.parent_id WHERE child.author_id<>parent.author_id),
    'follows',(SELECT count(*) FROM follows),
    'post_reactions',(SELECT count(*) FROM post_reactions),
    'notifications',(SELECT count(*) FROM notifications),
    'activity_events',(SELECT count(*) FROM statistics_activity_events),
    'source_bindings',(SELECT count(*) FROM school_source_bindings WHERE active),
    'post_states',(SELECT jsonb_agg(to_jsonb(states)) FROM (
        SELECT audit_status,visibility,audience,count(*) AS rows FROM posts GROUP BY audit_status,visibility,audience
    ) states),
    'text_bytes',(SELECT jsonb_build_object('min',min(octet_length(content)),
        'max',max(octet_length(content)),'mean',avg(octet_length(content))) FROM posts),
    'source_atomicity','NOT_VERIFIED',
    'source_recovery','NOT_VERIFIED'
)
