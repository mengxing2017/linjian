SELECT a.id, a.username, a.display_name, m.account_id IS NOT NULL AS can_view,
       lower(a.username) AS sort_name
FROM accounts a
LEFT JOIN dm_moderators m ON m.account_id = a.id
WHERE a.active AND a.lifecycle_state = 'active' AND a.platform_admin
  AND ($1 = '' OR strpos(lower(a.username), $1) > 0 OR strpos(lower(a.display_name), $1) > 0)
  AND ($2::boolean IS NULL OR (m.account_id IS NOT NULL) = $2)
  AND ($3::text IS NULL OR (lower(a.username), a.id) > ($3, $4::uuid))
ORDER BY sort_name, a.id
LIMIT 21
