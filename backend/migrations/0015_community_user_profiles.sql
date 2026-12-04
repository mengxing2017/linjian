CREATE TABLE community_profile_preferences (
    school_id uuid NOT NULL REFERENCES schools(id),
    account_id uuid NOT NULL REFERENCES accounts(id),
    likes_visibility text NOT NULL DEFAULT 'private' CHECK (likes_visibility IN ('private','public')),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (school_id, account_id)
);

CREATE INDEX profile_posts_author ON posts(school_id,author_id,display_published_at DESC,id DESC) WHERE visibility<>'deleted';
CREATE INDEX profile_comments_author ON comments(school_id,author_id,created_at DESC,id DESC) WHERE NOT deleted;
CREATE INDEX profile_reactions_actor ON post_reactions(school_id,account_id,kind,post_id);
CREATE INDEX profile_followers ON follows(school_id,target_id,follower_id);

CREATE FUNCTION linjian_community_user(school uuid, member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id
 JOIN school_memberships m ON m.account_id=a.id
 WHERE a.id=member AND a.active AND a.lifecycle_state='active' AND m.school_id=school AND m.role<>'revoked');
$$;

CREATE FUNCTION linjian_profile_post_readable(item posts, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT item.visibility<>'deleted' AND (item.author_id=viewer OR linjian_post_public(item))
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=item.author_id AND a.lifecycle_state='active')
 AND NOT linjian_post_disliked(item.school_id,item.id,viewer);
$$;

CREATE FUNCTION linjian_community_user_avatar(school uuid, member uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object(
  'avatar_url',CASE WHEN version IS NULL THEN NULL ELSE '/api/v1/schools/'||school||'/community-users/'||member||'/avatar?v='||version END,
  'avatar_version',version)
 FROM (SELECT coalesce(u.avatar_asset_id::text,u.default_avatar_key) AS version FROM miniapp_users u WHERE u.account_id=member) image;
$$;
