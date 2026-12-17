CREATE FUNCTION linjian_comment_heat_eligible(item comments) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT item.audit_status = 'approved' AND item.visibility = 'visible' AND NOT item.deleted
        AND EXISTS (SELECT 1 FROM accounts author WHERE author.id = item.author_id AND author.lifecycle_state = 'active')
$$;

CREATE FUNCTION linjian_comment_live_reactions(school uuid, comment uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE AS $$
    SELECT reaction.account_id
    FROM comment_reactions reaction
    JOIN accounts voter ON voter.id = reaction.account_id
    WHERE reaction.school_id = school AND reaction.comment_id = comment
      AND voter.lifecycle_state = 'active'
$$;
