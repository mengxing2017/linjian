WITH post_scope AS (
    SELECT post.id, post.school_id, linjian_post_public(post) AS is_public
    FROM posts post JOIN accounts owner ON owner.id = post.author_id
    WHERE post.school_id = $1 AND post.id = $2 AND post.visibility <> 'deleted'
      AND (post.author_id = $3 OR linjian_post_public(post)) AND owner.lifecycle_state = 'active'
), reply_heat AS (
    SELECT reply.root_id, count(*) AS total
    FROM post_scope post JOIN comments reply ON reply.school_id = post.school_id AND reply.post_id = post.id
    WHERE reply.id <> reply.root_id AND post.is_public AND linjian_comment_heat_eligible(reply)
    GROUP BY reply.root_id
), ranked_page AS MATERIALIZED (
    SELECT root.id, root.created_at,
        3 * CASE WHEN post.is_public AND linjian_comment_heat_eligible(root) THEN (
            SELECT count(*) FROM linjian_comment_live_reactions(root.school_id, root.id)
        ) ELSE 0 END + 7 * coalesce(reply_heat.total, 0) AS heat
    FROM post_scope post
    JOIN comments root ON root.school_id = post.school_id AND root.post_id = post.id
    LEFT JOIN reply_heat ON reply_heat.root_id = root.id
    WHERE root.parent_id IS NULL AND (linjian_comment_list_readable(root, $3) OR EXISTS (
        SELECT 1 FROM comments reply
        WHERE reply.school_id = root.school_id AND reply.post_id = root.post_id
          AND reply.root_id = root.id AND reply.id <> root.id AND linjian_comment_list_readable(reply, $3)
    ))
    ORDER BY heat DESC, root.created_at DESC, root.id DESC
    LIMIT $4 OFFSET $5
)
SELECT linjian_comment_thread(root, $3)
FROM ranked_page page JOIN comments root ON root.id = page.id
ORDER BY page.heat DESC, page.created_at DESC, page.id DESC
