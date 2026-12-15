school_id=$1 AND account_id=$2
AND n.deleted_at IS NULL
AND NOT EXISTS (
    SELECT 1 FROM posts hidden_post
    WHERE hidden_post.id=n.object_id AND hidden_post.school_id=n.school_id
      AND linjian_post_disliked(hidden_post.school_id,hidden_post.id,$2)
)
AND NOT EXISTS (
    SELECT 1 FROM comments hidden_comment
    WHERE hidden_comment.id=n.object_id AND hidden_comment.school_id=n.school_id
      AND (linjian_comment_disliked(hidden_comment.school_id,hidden_comment.id,$2)
           OR linjian_post_disliked(hidden_comment.school_id,hidden_comment.post_id,$2))
)
AND (
    n.kind NOT IN ('comment','moderation')
    OR EXISTS (
        SELECT 1 FROM posts p
        WHERE p.id=n.object_id AND p.school_id=n.school_id
          AND (p.author_id=$2 OR (linjian_post_public(p)))
    )
    OR EXISTS (
        SELECT 1 FROM comments c JOIN posts p ON p.id=c.post_id
        WHERE c.id=n.object_id AND c.school_id=n.school_id
          AND NOT c.deleted AND c.visibility='visible'
          AND p.visibility<>'deleted' AND (p.author_id=$2 OR linjian_post_public(p))
          AND (c.audit_status='approved' OR c.author_id=$2)
    )
)
