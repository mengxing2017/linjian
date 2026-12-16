SELECT linjian_public_post(post) - ARRAY['author_avatar_url','author_avatar_version','verification_badges']
    || jsonb_build_object(
        'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=post.school_id AND post_id=post.id AND kind='like'),
        'comment_count',(SELECT count(*) FROM comments WHERE school_id=post.school_id AND post_id=post.id AND audit_status='approved' AND visibility='visible' AND NOT deleted)
    )
FROM posts post WHERE school_id=$1 AND id=$2 AND linjian_post_public(post)
