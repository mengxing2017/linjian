SELECT p.id FROM posts p
WHERE p.school_id=n.school_id
  AND p.id=CASE n.kind
    WHEN 'like' THEN n.object_id
    WHEN 'comment' THEN (
      SELECT c.post_id FROM comments c
      WHERE c.id=n.object_id AND c.school_id=n.school_id
        AND NOT c.deleted AND c.visibility='visible'
        AND (c.audit_status='approved' OR c.author_id=$2)
    )
    ELSE NULL
  END
  AND p.visibility<>'deleted'
  AND ($6 OR p.author_id=$2 OR (p.audit_status='approved' AND p.visibility='visible'))
