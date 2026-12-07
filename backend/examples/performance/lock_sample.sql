WITH activity AS MATERIALIZED (
    SELECT pid, application_name, state, xact_start, query_start,
           wait_event_type, wait_event, query_id,
           pg_blocking_pids(pid) AS blocking_pids
    FROM pg_stat_activity
    WHERE datname = current_database() AND pid <> pg_backend_pid()
), blocked AS MATERIALIZED (
    SELECT * FROM activity
    WHERE cardinality(blocking_pids) > 0
    ORDER BY xact_start, pid
    LIMIT 64
), participants AS (
    SELECT pid FROM blocked
    UNION
    SELECT unnest(blocking_pids) FROM blocked
)
SELECT jsonb_build_object(
    'sampled_at', clock_timestamp(),
    'database_name', current_database(),
    'activity', (SELECT coalesce(jsonb_agg(to_jsonb(summary)), '[]') FROM (
        SELECT state, wait_event_type, wait_event, count(*)
        FROM activity GROUP BY state, wait_event_type, wait_event
    ) summary),
    'stats', (SELECT to_jsonb(stats) - 'datid' - 'datname' - 'stats_reset'
              FROM pg_stat_database stats WHERE datname = current_database()),
    'ungranted_locks', (SELECT count(*) FROM pg_locks locks
                        JOIN activity ON activity.pid = locks.pid WHERE NOT locks.granted),
    'oldest_transaction_seconds', (SELECT coalesce(max(extract(epoch FROM now() - xact_start)), 0) FROM activity),
    'blocking_chain_limit', 64,
    'blocking_chain_total', (SELECT count(*) FROM activity WHERE cardinality(blocking_pids) > 0),
    'blocking_chains', (SELECT coalesce(jsonb_agg(to_jsonb(blocked)), '[]') FROM blocked),
    'blockers', (SELECT coalesce(jsonb_agg(to_jsonb(activity)), '[]') FROM activity
                 WHERE pid IN (SELECT pid FROM participants)),
    'lock_details', (SELECT coalesce(jsonb_agg(to_jsonb(details)), '[]') FROM (
        SELECT locks.pid, locks.locktype, locks.database,
               locks.relation::regclass::text AS relation, locks.page, locks.tuple,
               locks.transactionid::text, locks.virtualxid, locks.mode, locks.granted, locks.waitstart
        FROM pg_locks locks
        WHERE locks.pid IN (SELECT pid FROM participants)
    ) details)
)
