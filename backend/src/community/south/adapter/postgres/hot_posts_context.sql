SELECT transaction_timestamp(), to_jsonb(ranking_settings)-'school_id', ARRAY(
    SELECT recommendation.post_id
    FROM school_hot_recommendations recommendation
    WHERE recommendation.school_id=school.id
      AND recommendation.period=coalesce($2::text,
          CASE WHEN ranking_settings.school_id IS NULL THEN 'week' ELSE ranking_settings.default_period END)
      AND recommendation.terminated_at IS NULL
      AND recommendation.starts_at<=transaction_timestamp()
      AND recommendation.ends_at>transaction_timestamp()
    ORDER BY recommendation.priority, recommendation.id
)
FROM schools school
LEFT JOIN school_hot_rankings ranking_settings ON ranking_settings.school_id=school.id
WHERE school.id=$1 AND school.active
