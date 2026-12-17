WITH viewer AS (
    SELECT EXISTS (
        SELECT 1 FROM accounts actor
        WHERE actor.id = $3 AND actor.active AND actor.lifecycle_state = 'active' AND actor.account_kind = 'ordinary'
          AND ($5 OR EXISTS (
              SELECT 1 FROM miniapp_users member
              JOIN school_memberships membership ON membership.account_id = member.account_id
              JOIN sessions session ON session.account_id = member.account_id
              WHERE member.account_id = actor.id AND membership.school_id = $1 AND membership.role <> 'revoked'
                AND session.token_hash = $6 AND session.kind = 'miniapp' AND linjian_session_valid(session)
                AND linjian_miniapp_status(member.status, member.ban_expires_at, statement_timestamp()) = 'normal'
                AND EXISTS (SELECT 1 FROM miniapp_phone_bindings binding
                    WHERE binding.account_id = actor.id AND binding.status = 'verified')
          ))
    ) AS can_like
)
SELECT item.id, likes.total, likes.liked, viewer.can_like AND eligibility.is_public
FROM comments item
JOIN posts post ON post.id = item.post_id AND post.school_id = item.school_id
JOIN accounts owner ON owner.id = post.author_id
CROSS JOIN viewer
CROSS JOIN LATERAL (
    SELECT linjian_post_public(post) AND owner.lifecycle_state = 'active'
        AND linjian_comment_heat_eligible(item) AS is_public
) eligibility
CROSS JOIN LATERAL (
    SELECT count(*) AS total, coalesce(bool_or(voter = $3), false) AS liked
    FROM linjian_comment_live_reactions(item.school_id, item.id) AS voters(voter)
    WHERE eligibility.is_public
) likes
WHERE item.school_id = $1 AND item.post_id = $2 AND item.id = ANY($4)
  AND linjian_comment_list_readable(item, $3) AND NOT linjian_comment_disliked($1, item.id, $3)
