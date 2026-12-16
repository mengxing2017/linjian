WITH eligible AS (
    SELECT id, school_id, display_published_at, NULL::integer AS manual_order
    FROM posts
    WHERE school_id=$1 AND linjian_post_public_at(posts, $12)
      AND display_published_at BETWEEN $2 AND $3 AND id<>ALL($10::uuid[])
    UNION ALL
    SELECT id, school_id, display_published_at, array_position($10::uuid[], id)
    FROM posts
    WHERE school_id=$1 AND id=ANY($10::uuid[]) AND linjian_post_public_at(posts, $12)
), candidates AS MATERIALIZED (
    SELECT * FROM eligible
), likes AS (
    SELECT reaction.post_id, count(*) AS like_count
    FROM post_reactions reaction
    WHERE reaction.school_id=$1 AND reaction.kind='like'
      AND reaction.post_id=ANY(ARRAY(SELECT id FROM candidates))
    GROUP BY reaction.post_id
), replies AS (
    SELECT comment.post_id, count(*) AS comment_count
    FROM comments comment
    WHERE comment.school_id=$1 AND comment.audit_status='approved'
      AND comment.visibility='visible' AND NOT comment.deleted
      AND comment.post_id=ANY(ARRAY(SELECT id FROM candidates))
    GROUP BY comment.post_id
), counted AS (
    SELECT candidate.*, coalesce(likes.like_count,0) AS like_count,
        coalesce(replies.comment_count,0) AS comment_count
    FROM candidates candidate
    LEFT JOIN likes ON likes.post_id=candidate.id
    LEFT JOIN replies ON replies.post_id=candidate.id
), scored AS (
    SELECT *, (like_count + $4 * comment_count)::double precision /
        power(greatest(0, date_part('epoch', $3 - display_published_at) / 3600.0) + $5, $6) AS score
    FROM counted
    WHERE manual_order IS NOT NULL OR like_count + $4 * comment_count >= $7
), recent AS MATERIALIZED (
    SELECT id FROM scored WHERE manual_order IS NULL AND display_published_at >= $3 - interval '48 hours'
    ORDER BY score DESC, display_published_at DESC, id ASC
    LIMIT greatest(0, least(2, $11::bigint - (SELECT count(*) FROM scored WHERE manual_order IS NOT NULL)))
), automatic AS MATERIALIZED (
    SELECT id FROM scored WHERE manual_order IS NULL AND id NOT IN (SELECT id FROM recent)
    ORDER BY score DESC, display_published_at DESC, id ASC
    LIMIT greatest(0, $11::bigint - (SELECT count(*) FROM scored WHERE manual_order IS NOT NULL) - (SELECT count(*) FROM recent))
), ordered AS (
    SELECT *, id IN (SELECT id FROM recent UNION ALL SELECT id FROM automatic) AS in_top FROM scored
), disliked AS MATERIALIZED (
    SELECT post_id FROM post_content_preferences WHERE school_id=$1 AND account_id=$9::uuid
), shortlist AS (
    SELECT * FROM ordered
    ORDER BY manual_order NULLS LAST, in_top DESC, score DESC, display_published_at DESC, id ASC
    LIMIT $8 + (SELECT count(*) FROM disliked)
), ranked AS (
    SELECT *, row_number() OVER (ORDER BY manual_order NULLS LAST, in_top DESC,
        score DESC, display_published_at DESC, id ASC) AS rank FROM shortlist
), selected AS MATERIALIZED (
    SELECT * FROM ranked WHERE id NOT IN (SELECT post_id FROM disliked)
    ORDER BY rank LIMIT $8
)
SELECT selected.id, selected.school_id,
    selected.rank,
    post.title, post.content, EXISTS(SELECT 1 FROM post_images image WHERE image.post_id=post.id) AS has_images, like_count, comment_count
FROM selected JOIN posts post ON post.id=selected.id AND post.school_id=selected.school_id ORDER BY rank
