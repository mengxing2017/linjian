SELECT post.id, post.school_id, cached.rank, post.title, post.content,
    EXISTS(SELECT 1 FROM post_images image WHERE image.post_id=post.id) AS has_images,
    likes.total AS like_count, replies.total AS comment_count
FROM unnest($1::uuid[]) WITH ORDINALITY AS cached(id, rank)
JOIN posts post ON post.id=cached.id AND post.school_id=$2
CROSS JOIN LATERAL (
    SELECT count(*) AS total FROM post_reactions reaction
    WHERE reaction.school_id=$2 AND reaction.post_id=post.id AND reaction.kind='like'
) likes
CROSS JOIN LATERAL (
    SELECT count(*) AS total FROM comments comment
    WHERE comment.school_id=$2 AND comment.post_id=post.id
      AND comment.audit_status='approved' AND comment.visibility='visible' AND NOT comment.deleted
) replies
WHERE linjian_post_public_at(post, $3)
  AND (post.id=ANY($5::uuid[]) OR (post.display_published_at BETWEEN $4 AND $3 AND likes.total + $7 * replies.total >= $8))
  AND NOT EXISTS (
      SELECT 1 FROM post_content_preferences preference
      WHERE preference.school_id=$2 AND preference.account_id=$6::uuid AND preference.post_id=post.id
  )
ORDER BY cached.rank LIMIT $9
