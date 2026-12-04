WITH readable AS MATERIALIZED (
 SELECT p.* FROM posts p WHERE p.school_id=$1 AND p.author_id=$2 AND linjian_profile_post_readable(p,$3)
), received AS (
 SELECT r.kind,count(*) AS total FROM post_reactions r JOIN readable p ON p.id=r.post_id AND p.school_id=r.school_id
 WHERE p.audience='public' AND p.audit_status='approved' AND p.visibility='visible' GROUP BY r.kind
)
SELECT jsonb_build_object(
 'post_count',(SELECT count(*) FROM readable),
 'collection_count',(SELECT count(*) FROM post_reactions r JOIN posts p ON p.id=r.post_id AND p.school_id=r.school_id WHERE r.school_id=$1 AND r.account_id=$2 AND r.kind='collect' AND linjian_profile_post_readable(p,$3)),
 'received_like_count',coalesce((SELECT total FROM received WHERE kind='like'),0),
 'received_collect_count',coalesce((SELECT total FROM received WHERE kind='collect'),0),
 'following_count',(SELECT count(*) FROM follows f WHERE f.school_id=$1 AND f.follower_id=$2 AND linjian_community_user($1,f.target_id)),
 'follower_count',(SELECT count(*) FROM follows f WHERE f.school_id=$1 AND f.target_id=$2 AND linjian_community_user($1,f.follower_id))
)
