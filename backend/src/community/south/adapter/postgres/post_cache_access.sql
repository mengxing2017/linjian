SELECT coalesce(versions.version,'00000000-0000-0000-0000-000000000000') AS version,
       EXISTS(
           SELECT 1 FROM accounts account
           JOIN miniapp_users viewer ON viewer.account_id=account.id
           JOIN school_memberships membership ON membership.account_id=account.id
           JOIN sessions session ON session.account_id=account.id
           WHERE account.id=$2 AND account.active AND account.lifecycle_state='active'
             AND membership.school_id=school.id AND membership.role<>'revoked'
             AND session.token_hash=$3 AND session.kind='miniapp' AND linjian_session_valid(session)
             AND linjian_miniapp_status(viewer.status,viewer.ban_expires_at,statement_timestamp())='normal'
       ) AS authorized,
       EXISTS(SELECT 1 FROM miniapp_phone_bindings WHERE account_id=$2 AND status='verified') AS phone_verified,
       statement_timestamp() AS checked_at,
       coalesce((
           SELECT jsonb_agg(jsonb_build_object(
               'id',post.id,'liked',EXISTS(SELECT 1 FROM post_reactions reaction
                  WHERE reaction.school_id=school.id AND reaction.account_id=$2
                    AND reaction.post_id=post.id AND reaction.kind='like'),
               'disliked',linjian_post_disliked(school.id,post.id,$2),
               'author_active',author.lifecycle_state='active',
               'profile',jsonb_build_object('author_name',coalesce(profile.nickname,author.display_name))
                  || linjian_author_avatar(post.author_id,school.id,'posts',post.id)
           ) ORDER BY candidate.ordinality)
           FROM unnest($4::uuid[]) WITH ORDINALITY candidate(id,ordinality)
           JOIN posts post ON post.id=candidate.id AND post.school_id=school.id AND linjian_post_public(post)
           JOIN accounts author ON author.id=post.author_id
           LEFT JOIN miniapp_users profile ON profile.account_id=author.id
       ),'[]'::jsonb) AS rows
FROM schools school LEFT JOIN post_read_versions versions ON versions.school_id=school.id
WHERE school.id=$1 AND school.active
