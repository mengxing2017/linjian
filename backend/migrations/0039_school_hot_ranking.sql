CREATE TABLE school_hot_rankings (
    school_id uuid PRIMARY KEY REFERENCES schools(id) ON DELETE CASCADE,
    week_enabled boolean NOT NULL DEFAULT true,
    month_enabled boolean NOT NULL DEFAULT false,
    week_limit smallint NOT NULL DEFAULT 10 CHECK (week_limit BETWEEN 1 AND 20),
    month_limit smallint NOT NULL DEFAULT 10 CHECK (month_limit BETWEEN 1 AND 20),
    default_period text DEFAULT 'week',
    revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0),
    CHECK (CASE default_period WHEN 'week' THEN week_enabled WHEN 'month' THEN month_enabled
        ELSE default_period IS NULL AND NOT week_enabled AND NOT month_enabled END)
);

CREATE TABLE school_hot_recommendations (
    id uuid PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    period text NOT NULL CHECK (period IN ('week', 'month')),
    post_id uuid NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    priority integer NOT NULL CHECK (priority BETWEEN 1 AND 9999),
    reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 500),
    revision bigint NOT NULL DEFAULT 1,
    terminated_at timestamptz,
    termination text CHECK (termination IN ('withdrawn', 'post_unavailable')),
    CHECK ((terminated_at IS NULL) = (termination IS NULL)),
    CHECK (ends_at > starts_at AND ends_at - starts_at <= CASE period
        WHEN 'week' THEN interval '168 hours' ELSE interval '720 hours' END)
);

CREATE INDEX school_hot_recommendation_schedule ON school_hot_recommendations(school_id, period, ends_at, starts_at)
    WHERE terminated_at IS NULL;
CREATE INDEX school_hot_recommendation_post ON school_hot_recommendations(school_id, post_id)
    WHERE terminated_at IS NULL;

CREATE FUNCTION invalidate_school_hot_recommendations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF linjian_post_public(NEW) THEN RETURN NULL; END IF;
    END IF;
    WITH previous AS MATERIALIZED (
        SELECT item.* FROM school_hot_recommendations item
        WHERE item.school_id = OLD.school_id AND item.post_id = OLD.id
          AND item.terminated_at IS NULL AND item.ends_at > statement_timestamp()
        FOR UPDATE
    ), changed AS (
        UPDATE school_hot_recommendations item
        SET terminated_at = statement_timestamp(), termination = 'post_unavailable', revision = item.revision + 1
        FROM previous WHERE item.id = previous.id
        RETURNING item.*, to_jsonb(previous) AS previous_value
    )
    INSERT INTO audit_events(id, school_id, action, object_id, detail)
    SELECT gen_random_uuid(), school_id, 'hot_ranking.recommendation.invalidated', id,
        jsonb_build_object('before', previous_value, 'after', to_jsonb(changed) - 'previous_value', 'reason', termination)
    FROM changed;
    RETURN NULL;
END $$;

CREATE TRIGGER school_hot_recommendation_invalidation
    AFTER UPDATE ON posts FOR EACH ROW
    WHEN ((OLD.audience, OLD.audit_status, OLD.visibility, OLD.admin_author_only, OLD.display_published_at)
        IS DISTINCT FROM (NEW.audience, NEW.audit_status, NEW.visibility, NEW.admin_author_only, NEW.display_published_at))
    EXECUTE FUNCTION invalidate_school_hot_recommendations();

CREATE TRIGGER school_hot_recommendation_deletion
    AFTER DELETE ON posts FOR EACH ROW EXECUTE FUNCTION invalidate_school_hot_recommendations();

DO $migration$
DECLARE definitions jsonb;
BEGIN
    SELECT forum_permission_catalog() || jsonb_agg(jsonb_build_object(
        'id', item.id, 'key', 'operation.hot-ranking.'||item.verb, 'name', item.title,
        'description', item.title||'（本校）', 'group', '运营展示',
        'applicable_roles', jsonb_build_array('admin','operator'),
        'default_by_role', jsonb_build_object('admin',false,'operator',false),
        'requires', CASE WHEN item.verb='read' THEN '[]'::jsonb ELSE '["operation.hot-ranking.read"]'::jsonb END,
        'high_risk', false) ORDER BY item.id)
    INTO definitions FROM (VALUES ('P66','read','查看本校热榜'), ('P67','manage','管理本校热榜')) AS item(id,verb,title);
    EXECUTE format('CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb LANGUAGE sql IMMUTABLE PARALLEL SAFE AS %L',
        format('SELECT %L::jsonb', definitions::text));
END
$migration$;
