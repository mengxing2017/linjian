SELECT (CASE WHEN c.deleted THEN to_jsonb(c)-'content' ELSE linjian_comment_document(c) END)
    || forum_decision_details(c.school_id,c.id,'comment',c.decision_revision,c.audit_status)
    || jsonb_build_object(
        '_post', CASE WHEN p.visibility <> 'deleted' AND (forum_has_permission($2,$1,'content.post.read') OR linjian_post_public(p))
            THEN jsonb_build_object('title',p.title,'content',p.content,'images',linjian_post_image_urls(p.id)) END,
        'report_count', CASE WHEN forum_has_permission($2,$1,'content.case.read') THEN reports.total END,
        'disposition_history', CASE WHEN $3::uuid IS NOT NULL THEN (
            SELECT coalesce(jsonb_agg(jsonb_build_object('id',event.id,'actor_id',event.actor_id,
                'action',event.action,'detail',CASE WHEN event.detail->>'case_id' IS NOT NULL
                    AND NOT forum_has_permission($2,$1,'content.case.read') THEN event.detail-'reason'-'case_id'-'disposition_id'
                    ELSE event.detail END,'created_at',event.created_at)
                ORDER BY event.created_at DESC,event.id DESC),'[]'::jsonb)
            FROM audit_events event WHERE event.school_id=c.school_id AND event.object_id=c.id
                AND event.action IN ('comment.visibility','comment.delete')
        ) END
    )
FROM comments c
JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
JOIN accounts author ON author.id=c.author_id
JOIN accounts owner ON owner.id=p.author_id
LEFT JOIN LATERAL (
    SELECT count(*) AS total FROM cases r
    WHERE r.school_id=c.school_id AND r.comment_id=c.id AND r.deleted_at IS NULL
) reports ON forum_has_permission($2,$1,'content.case.read')
WHERE c.school_id=$1 AND forum_has_permission($2,$1,'content.comment.read')
    AND ($3 IS NULL OR c.id=$3)
    AND (c.deleted OR p.visibility<>'deleted')
    AND ($4::boolean IS NULL OR c.deleted=$4)
    AND ($5::uuid IS NULL OR c.post_id=$5)
    AND ($6::uuid IS NULL OR c.author_id=$6)
    AND ($7::boolean IS NULL OR (forum_has_permission($2,$1,'content.case.read') AND (reports.total>0)=$7))
    AND ($8::text IS NULL OR $8='' OR c.audit_status=$8)
    AND ($9::text IS NULL OR $9='' OR c.visibility=$9)
    AND ($10='%%' OR (author.lifecycle_state='active' AND owner.lifecycle_state='active'
        AND ((NOT c.deleted AND c.content ILIKE $10)
            OR (p.visibility<>'deleted' AND (forum_has_permission($2,$1,'content.post.read') OR linjian_post_public(p))
                AND (p.title ILIKE $10 OR p.content ILIKE $10)))))
ORDER BY c.created_at DESC,c.id DESC LIMIT $11 OFFSET $12;
