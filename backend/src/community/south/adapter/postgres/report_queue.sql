WITH permissions AS (
    SELECT forum_has_permission($2,$1,'content.post.read') AS post_read,
           forum_has_permission($2,$1,'content.comment.read') AS comment_read
), filtered AS (
    SELECT item.id, item.created_at, item.state, item.comment_id, item.content, item.reason_category,
           CASE WHEN item.comment_id IS NULL THEN 'post' ELSE 'comment' END AS target_type,
           CASE WHEN item.comment_id IS NULL AND permissions.post_read AND entry.visibility<>'deleted'
                THEN coalesce(nullif(entry.title,''), left(entry.content,120))
                WHEN permissions.comment_read AND reply.id IS NOT NULL AND NOT reply.deleted THEN left(reply.content,120) END AS target_label,
           CASE WHEN item.comment_id IS NULL AND permissions.post_read THEN entry.visibility
                WHEN permissions.comment_read AND reply.id IS NOT NULL THEN CASE WHEN reply.deleted THEN 'deleted' ELSE reply.visibility END END AS target_status,
           item.handled_at, handler.display_name AS handled_by_name
    FROM cases item CROSS JOIN permissions
    LEFT JOIN posts entry ON entry.school_id=item.school_id AND entry.id=item.post_id AND permissions.post_read
    LEFT JOIN comments reply ON reply.school_id=item.school_id AND reply.id=item.comment_id AND permissions.comment_read
    LEFT JOIN accounts handler ON handler.id=item.handled_by
    WHERE item.school_id=$1 AND item.kind='report' AND item.deleted_at IS NULL
      AND ($3::text IS NULL OR (item.comment_id IS NULL)=($3='post'))
      AND ($4::date IS NULL OR item.created_at>=($4::timestamp AT TIME ZONE 'Asia/Shanghai'))
      AND ($5::date IS NULL OR item.created_at<(($5::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))
      AND ($6::uuid IS NULL OR item.comment_id=$6)
      AND ($7::uuid IS NULL OR (item.comment_id IS NULL AND item.post_id=$7))
      AND ($8='' OR strpos(lower(item.content),lower($8))>0 OR strpos(item.id::text,lower($8))>0
           OR strpos(lower(coalesce(item.reason_category,'')),lower($8))>0
           OR (item.comment_id IS NULL AND entry.visibility<>'deleted' AND strpos(lower(entry.title||' '||entry.content),lower($8))>0)
           OR (NOT reply.deleted AND strpos(lower(reply.content),lower($8))>0))
), page AS (
    SELECT * FROM filtered WHERE (state='open')=$9
    ORDER BY CASE WHEN $10 THEN created_at END ASC, CASE WHEN $10 THEN id END ASC,
             created_at DESC, id DESC
    LIMIT $11 OFFSET $12
)
SELECT jsonb_build_object('id',$1,'open_count',(SELECT count(*) FROM filtered WHERE state='open'),
    'closed_count',(SELECT count(*) FROM filtered WHERE state<>'open'),
    'items',coalesce((SELECT jsonb_agg(to_jsonb(page)-'comment_id' ORDER BY
        CASE WHEN $10 THEN page.created_at END ASC, CASE WHEN $10 THEN page.id END ASC,
        page.created_at DESC,page.id DESC) FROM page),'[]'::jsonb))
