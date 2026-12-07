INSERT INTO posts(id,school_id,author_id,title,content,audit_status,visibility,created_via,audience,created_at,display_published_at)
SELECT md5('linjian-perf-post-'||seq)::uuid,account.school_id,account.account_id,
       '校园纯文字讨论'||seq,
       '基线正文 '||seq||E'\n'||repeat('校园 abc，讨论。',greatest(0,
           (CASE WHEN seq%100<70 THEN 1024 WHEN seq%100<95 THEN 4096 ELSE 16384 END
            -octet_length('基线正文 '||seq||E'\n'))/octet_length('校园 abc，讨论。'))),
       'pending',CASE WHEN seq%20=1 THEN 'hidden' WHEN seq%20=2 THEN 'deleted' ELSE 'visible' END,
       'miniapp',CASE WHEN seq%20=3 THEN 'author_only' ELSE 'public' END,
       now()-seq*interval '1 second',now()-seq*interval '1 second'
FROM generate_series($1,$2) seq
JOIN linjian_perf_accounts account ON account.sequence=1+(seq-1)%$3
