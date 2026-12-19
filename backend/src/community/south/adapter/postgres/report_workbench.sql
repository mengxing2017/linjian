WITH permissions AS (
    SELECT forum_has_permission($3,$1,'content.case.resolve') AS can_resolve,
           forum_has_permission($3,$1,'content.post.read') AS post_read,
           forum_has_permission($3,$1,'content.comment.read') AS comment_read
)
SELECT jsonb_build_object(
    'id',item.id,'school_id',item.school_id,'state',item.state,'revision',item.revision,
    'target_type',CASE WHEN item.comment_id IS NULL THEN 'post' ELSE 'comment' END,
    'post_id',item.post_id,'comment_id',item.comment_id,'content',item.content,'images',item.images,
    'reason_category',item.reason_category,'created_at',item.created_at,'handled_at',item.handled_at,
    'reporter_name',coalesce(nullif(reporter.nickname,''),account.display_name),
    'handled_by_name',handler.display_name,'resolution',CASE WHEN disposition.id IS NULL THEN item.resolution ELSE '' END,
    'target', CASE WHEN item.comment_id IS NULL AND permissions.post_read AND entry.id IS NOT NULL THEN
        jsonb_build_object('revision',entry.revision,'status',entry.visibility,
            'title',CASE WHEN entry.visibility<>'deleted' THEN entry.title END,
            'content',CASE WHEN entry.visibility<>'deleted' THEN entry.content END)
        WHEN item.comment_id IS NOT NULL AND permissions.comment_read AND reply.id IS NOT NULL THEN
        jsonb_build_object('revision',reply.revision,'status',CASE WHEN reply.deleted THEN 'deleted' ELSE reply.visibility END,
            'content',CASE WHEN NOT reply.deleted THEN reply.content END,
            'parent_title',CASE WHEN parent.visibility<>'deleted' AND (permissions.post_read OR linjian_post_public(parent)) THEN parent.title END)
        END,
    'comment_evidence', CASE WHEN permissions.comment_read THEN item.comment_evidence END,
    'disposition', CASE WHEN permissions.post_read AND item.comment_id IS NULL OR permissions.comment_read AND item.comment_id IS NOT NULL
        THEN disposition.result ELSE disposition.result-'effect'-'action'-'note' END,
    'related_open_count', related.count,
    'latest_content_action', last_action.summary,
    'allowed_actions', CASE WHEN item.state<>'open' OR NOT permissions.can_resolve THEN '[]'::jsonb ELSE
        '["uphold_no_action","dismiss"]'::jsonb
        || CASE WHEN item.comment_id IS NULL AND permissions.post_read AND entry.visibility NOT IN ('offline','deleted')
               AND forum_has_permission($3,$1,'content.post.visibility') THEN '["take_post_offline"]'::jsonb ELSE '[]'::jsonb END
        || CASE WHEN item.comment_id IS NOT NULL AND permissions.comment_read AND NOT reply.deleted AND reply.visibility='visible'
               AND forum_has_permission($3,$1,'content.comment.visibility') THEN '["hide_comment"]'::jsonb ELSE '[]'::jsonb END
        || CASE WHEN (item.comment_id IS NULL AND permissions.post_read AND entry.visibility<>'deleted'
               AND forum_has_permission($3,$1,'content.post.delete')) OR (item.comment_id IS NOT NULL AND permissions.comment_read
               AND NOT reply.deleted AND forum_has_permission($3,$1,'content.comment.delete'))
               THEN '["delete_target"]'::jsonb ELSE '[]'::jsonb END END
)
FROM cases item CROSS JOIN permissions
LEFT JOIN posts entry ON entry.school_id=item.school_id AND entry.id=item.post_id AND permissions.post_read
LEFT JOIN comments reply ON reply.school_id=item.school_id AND reply.id=item.comment_id AND permissions.comment_read
LEFT JOIN posts parent ON parent.school_id=reply.school_id AND parent.id=reply.post_id
LEFT JOIN accounts account ON account.id=item.account_id
LEFT JOIN miniapp_users reporter ON reporter.account_id=item.account_id
LEFT JOIN accounts handler ON handler.id=item.handled_by
LEFT JOIN report_dispositions disposition ON disposition.school_id=item.school_id AND disposition.case_id=item.id
LEFT JOIN LATERAL (
    SELECT jsonb_build_object('status',CASE WHEN event.action IN ('post.delete','comment.delete') THEN 'deleted'
           WHEN event.action='post.status' THEN event.detail->>'visibility' ELSE event.detail->>'to' END,
           'handled_at',event.created_at,'handled_by_name',executor.display_name) AS summary
    FROM audit_events event LEFT JOIN accounts executor ON executor.id=event.actor_id
    WHERE event.school_id=item.school_id AND (
        (reply.id IS NOT NULL AND event.object_id=reply.id AND event.action IN ('comment.visibility','comment.delete'))
        OR (entry.id IS NOT NULL AND item.comment_id IS NULL AND event.object_id=entry.id AND event.action IN ('post.status','post.delete'))
    )
    ORDER BY event.created_at DESC,event.id DESC LIMIT 1
) last_action ON true
CROSS JOIN LATERAL (
   SELECT count(*) FROM cases other WHERE other.school_id=item.school_id AND other.kind='report'
      AND other.deleted_at IS NULL AND other.state='open' AND other.id<>item.id
      AND ((item.comment_id IS NOT NULL AND other.comment_id=item.comment_id)
        OR (item.comment_id IS NULL AND other.comment_id IS NULL AND other.post_id=item.post_id))
) related
WHERE item.school_id=$1 AND item.id=$2 AND item.kind='report' AND item.deleted_at IS NULL
