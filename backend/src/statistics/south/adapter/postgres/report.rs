use super::*;
use std::collections::BTreeMap;

impl Repository {
    pub(super) async fn report(&self, a: &Actor, school: Option<Uuid>, q: Query) -> Result<Report> {
        let mut tx = self.0.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('statement_timeout',$1,true)")
            .bind(format!("{}ms", self.1.timeout_ms))
            .execute(&mut *tx)
            .await?;
        authorize(&mut tx, a, school, "statistics.school.read").await?;
        let now: DateTime<Utc> = sqlx::query_scalar("SELECT transaction_timestamp()")
            .fetch_one(&mut *tx)
            .await?;
        let view = q.view()?.to_string();
        require(
            view != "schools" || school.is_none(),
            "学校对比仅支持平台范围",
        )?;
        let mut plan = Plan::new(&q, now)?;
        if matches!(view.as_str(), "overview" | "schools") {
            plan.buckets.clear();
        }
        require(
            school.is_none() || q.school_ids.is_none() && q.school_status.is_none(),
            "单校范围不接受学校筛选",
        )?;
        require(
            q.school_status
                .as_deref()
                .is_none_or(|x| matches!(x, "normal" | "hidden")),
            "学校状态无效",
        )?;
        let requested = q
            .school_ids
            .as_deref()
            .map(|s| {
                s.split(',')
                    .map(|x| {
                        x.parse::<Uuid>()
                            .map_err(|_| Error::Invalid("学校筛选无效".into()))
                    })
                    .collect::<Result<Vec<_>>>()
            })
            .transpose()?;
        if let Some(ids) = &requested {
            require(!ids.is_empty() && ids.len() <= 100, "学校筛选最多 100 所")?;
        }
        let schools=sqlx::query("SELECT id,name,active FROM schools WHERE ($1::uuid IS NULL OR id=$1) AND ($2::uuid[] IS NULL OR id=ANY($2)) AND ($3::text IS NULL OR active=($3='normal')) ORDER BY id").bind(school).bind(&requested).bind(&q.school_status).fetch_all(&mut *tx).await?;
        let ids: Vec<Uuid> = schools.iter().map(|r| r.get("id")).collect();
        if let Some(s) = school
            && !ids.contains(&s)
        {
            return Err(Error::NotFound);
        }
        if let Some(wanted) = requested {
            require(
                wanted.iter().all(|x| ids.contains(x)),
                "所选学校不存在或不符合状态筛选",
            )?;
        }
        let full = school.is_none() && q.school_ids.is_none() && q.school_status.is_none();
        let data = coverage(&mut tx, now, self.1.retention_months).await?;
        let mut activity_comparisons = BTreeMap::new();
        if let (ActivityStatus::Delayed, Some(until)) = data.activity_at(&plan.window)
            && matches!(view.as_str(), "activity" | "overview" | "schools")
            && !plan.comparisons.is_empty()
        {
            let aligned = Plan::with_progress(&q, now, until)?.comparisons;
            if view == "activity" {
                plan.comparisons = aligned;
            } else {
                activity_comparisons.extend(aligned);
            }
        }
        let mut windows = vec![plan.window.clone()];
        windows.extend(plan.buckets.clone());
        for (kind, w) in &plan.comparisons {
            if let Some(w) = w {
                windows.push(w.clone());
                let mut bs = if plan.buckets.is_empty() {
                    Vec::new()
                } else {
                    buckets(w.start_at, w.end_at, &plan.granularity, now)?
                };
                for b in &mut bs {
                    b.key = format!("{kind}-{}", b.key);
                }
                windows.extend(bs.clone());
            }
        }
        let mut scopes = BTreeMap::new();
        if view == "schools" {
            for r in &schools {
                let id: Uuid = r.get("id");
                let mut ws = vec![plan.window.clone()];
                ws.extend(plan.comparisons.iter().filter_map(|(_, w)| w.clone()));
                for mut w in ws {
                    let aligned = activity_comparisons.get(&w.key).cloned();
                    w.key = format!("school-{id}-{}", w.key);
                    if let Some(aligned) = aligned {
                        activity_comparisons.insert(w.key.clone(), aligned);
                    }
                    scopes.insert(w.key.clone(), vec![id]);
                    windows.push(w);
                }
            }
        }
        let all = aggregate(
            &mut tx,
            &windows,
            &ids,
            full,
            &data,
            &scopes,
            (&view, &activity_comparisons),
        )
        .await?;
        let summary = all[0].metrics.clone();
        let comparable_summary = comparable_metrics(&all[0]);
        let cov = all[0].coverage.clone();
        let buckets = all[1..1 + plan.buckets.len()].to_vec();
        let comparisons = plan
            .comparisons
            .iter()
            .map(|(kind, w)| {
                let m = all
                    .iter()
                    .find(|b| b.window.key == *kind)
                    .map(comparable_metrics);
                let changes = changes(&comparable_summary, &m.clone().unwrap_or_default());
                Comparison {
                    kind: kind.clone(),
                    window: w.clone(),
                    reason: w.is_none().then(|| "无可比同期".into()),
                    metrics: m,
                    changes,
                    buckets: all
                        .iter()
                        .filter(|b| b.window.key.starts_with(&format!("{kind}-bucket-")))
                        .map(|bucket| {
                            let mut bucket = bucket.clone();
                            bucket.metrics = comparable_metrics(&bucket);
                            bucket
                        })
                        .collect(),
                }
            })
            .collect();
        let current_state: Value = if view == "content" {
            sqlx::query_scalar(include_str!("../state.sql"))
                .bind(&ids)
                .bind(plan.window.start_at)
                .bind(plan.window.actual_end_at)
                .fetch_one(&mut *tx)
                .await?
        } else {
            json!({})
        };
        let groups: Value = if full && view == "registration" {
            sqlx::query_scalar("SELECT coalesce(jsonb_object_agg(school_assignment,n),'{}') FROM (SELECT school_assignment,count(*) AS n FROM statistics_registrations WHERE registered_at>=$1 AND registered_at<$2 AND time_quality='verified' GROUP BY school_assignment) g").bind(plan.window.start_at).bind(plan.window.actual_end_at).fetch_one(&mut *tx).await?
        } else {
            json!({})
        };
        let mut school_rows = Vec::new();
        if view == "schools" {
            let by_key: BTreeMap<&str, _> = all
                .iter()
                .map(|bucket| (bucket.window.key.as_str(), bucket))
                .collect();
            for r in &schools {
                let id: Uuid = r.get("id");
                let current = by_key
                    .get(format!("school-{id}-summary").as_str())
                    .copied()
                    .ok_or(Error::Unavailable)?;
                let previous = by_key
                    .get(
                        format!(
                            "school-{id}-{}",
                            if plan.period == "year" {
                                "year"
                            } else {
                                "previous"
                            }
                        )
                        .as_str(),
                    )
                    .copied()
                    .map(comparable_metrics)
                    .unwrap_or_default();
                school_rows.push(SchoolRow {
                    id,
                    name: r.get("name"),
                    status: if r.get("active") { "normal" } else { "hidden" }.into(),
                    metrics: current.metrics.clone(),
                    coverage: current.coverage.clone(),
                    changes: changes(&comparable_metrics(current), &previous),
                });
            }
        }
        let report = Report {
            view,
            school_count: schools.len(),
            id: Uuid::new_v4(),
            school_id: school,
            school_ids: if full { Vec::new() } else { ids },
            school_names: if full {
                Vec::new()
            } else {
                schools.iter().map(|r| r.get("name")).collect()
            },
            full_site: full,
            timezone: "Asia/Shanghai".into(),
            period: plan.period,
            granularity: plan.granularity,
            window: plan.window,
            as_of: now,
            expires_at: now + Duration::seconds(self.1.snapshot_seconds),
            definition_version: 3,
            summary,
            coverage: cov,
            buckets,
            comparisons,
            current_state,
            registration_groups: groups,
            schools: school_rows,
        };
        tx.commit().await?;
        sqlx::query("INSERT INTO statistics_snapshots(id,owner_id,school_id,as_of,expires_at,definition_version,result) VALUES($1,$2,$3,$4,$5,3,$6)").bind(report.id).bind(a.id).bind(school).bind(now).bind(report.expires_at).bind(json!(report)).execute(&self.0).await?;
        Ok(report)
    }
}
