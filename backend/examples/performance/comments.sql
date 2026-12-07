WITH actors AS (
    SELECT school_id,min(account_id::text)::uuid AS account_id
    FROM linjian_perf_accounts GROUP BY school_id
), sequences AS (
    SELECT seq,1+(seq-1)%$3 AS post_sequence,(seq-1)/$3 AS layer
    FROM generate_series($1,$2) seq
)
INSERT INTO comments(id,school_id,post_id,author_id,content,audit_status,parent_id,root_id,deleted)
SELECT md5('linjian-perf-comment-'||seq)::uuid,post.school_id,post.id,
       CASE WHEN layer%2=0 THEN post.author_id ELSE actors.account_id END,
       '基线评论 '||seq||E'\n'||repeat('校园 abc，讨论。',greatest(0,
           (CASE WHEN seq%100<70 THEN 512 WHEN seq%100<95 THEN 1024 ELSE 2048 END
            -octet_length('基线评论 '||seq||E'\n'))/octet_length('校园 abc，讨论。'))),
       'approved',
       CASE WHEN layer%4<>0 THEN md5('linjian-perf-comment-'||(seq-$3))::uuid ELSE NULL END,
       md5('linjian-perf-comment-'||((layer/4*4)*$3+post_sequence))::uuid,
       post.visibility='deleted'
FROM sequences
JOIN posts post ON post.id=md5('linjian-perf-post-'||post_sequence)::uuid
JOIN actors ON actors.school_id=post.school_id
ORDER BY seq
