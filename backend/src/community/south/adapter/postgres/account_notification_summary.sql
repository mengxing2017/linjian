-- Separate simple kinds from content visibility checks so unrelated notifications
-- do not carry correlated post/comment subplan costs or require materialization.
WITH school_access AS MATERIALIZED (
    SELECT EXISTS (
        SELECT 1 FROM schools s JOIN school_memberships m ON m.school_id=s.id
        WHERE s.id=$1 AND s.active AND m.account_id=$2 AND m.role<>'revoked'
    ) AS allowed
), visible AS (
    SELECT n.kind,n.object_id,n.school_id
    FROM notifications n
    WHERE n.account_id=$2 AND n.read_at IS NULL AND n.deleted_at IS NULL
      AND (
          (n.scope='account' AND n.kind IN ('school_change_result','verification_result'))
          OR (n.scope='school' AND n.school_id=$1
              AND n.kind NOT IN ('comment','moderation')
              AND (SELECT allowed FROM school_access))
      )
    UNION ALL
    SELECT n.kind,n.object_id,n.school_id
    FROM notifications n
    LEFT JOIN posts p ON p.id=n.object_id AND p.school_id=n.school_id
    LEFT JOIN comments c ON c.id=n.object_id AND c.school_id=n.school_id
    LEFT JOIN posts cp ON cp.id=c.post_id
    WHERE n.account_id=$2 AND n.read_at IS NULL AND n.deleted_at IS NULL
      AND n.scope='school' AND n.school_id=$1
      AND (SELECT allowed FROM school_access)
      AND n.kind IN ('comment','moderation')
      AND (
          (p.id IS NOT NULL AND (p.author_id=$2 OR (linjian_post_public(p))))
          OR (c.id IS NOT NULL AND NOT c.deleted AND c.visibility='visible'
              AND cp.visibility<>'deleted' AND (cp.author_id=$2 OR linjian_post_public(cp))
              AND (c.audit_status='approved' OR c.author_id=$2))
      )
)
SELECT count(*) AS total,
       count(*) FILTER(WHERE kind='comment') AS comment,
       count(*) FILTER(WHERE kind='like') AS likes,
       count(*) FILTER(WHERE kind='follow') AS follow,
       count(*) FILTER(WHERE kind IN ('moderation','school_change_result','verification_result')) AS system
FROM visible n
WHERE NOT EXISTS (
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
