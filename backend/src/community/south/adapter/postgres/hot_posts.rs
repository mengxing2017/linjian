use super::Repository;
use crate::{
    business::{Actor, Error, Result},
    community::{domain::hot_posts::*, south::port::HotRankingStore},
};
use chrono::{DateTime, Utc};
use moka::future::Cache;
use sqlx::PgConnection;
use std::{sync::Arc, time::Duration};
use uuid::Uuid;

const CACHE_LIMIT: u8 = 64;
const CACHE_TTL: Duration = Duration::from_secs(60);
pub(super) type RankingCache = Cache<RankingKey, Arc<CachedRanking>>;

#[derive(Clone, PartialEq, Eq, Hash)]
pub(super) struct RankingKey {
    school: Uuid,
    period: Period,
    revision: i64,
    manual: Vec<Uuid>,
}

pub(super) fn ranking_cache() -> RankingCache {
    Cache::builder()
        .max_capacity(512)
        .time_to_live(CACHE_TTL)
        .build()
}

pub(super) struct CachedRanking {
    at: DateTime<Utc>,
    ids: Vec<Uuid>,
}

impl CachedRanking {
    async fn verify(
        &self,
        connection: &mut PgConnection,
        ranking: &Ranking<'_>,
    ) -> Result<Vec<HotPostSummary>> {
        let policy = HotPostPolicy::default();
        let rows = sqlx::query_as(include_str!("hot_posts_cached.sql"))
            .bind(&self.ids)
            .bind(ranking.school)
            .bind(ranking.at)
            .bind(ranking.at - ranking.period.window())
            .bind(ranking.manual)
            .bind(ranking.viewer)
            .bind(policy.comment_weight)
            .bind(policy.minimum_engagement)
            .bind(i64::from(ranking.effective_limit))
            .fetch_all(connection)
            .await?;
        Ok(summaries(rows))
    }
}

type RankRow = (Uuid, Uuid, i64, String, String, bool, i64, i64);

fn summaries(rows: Vec<RankRow>) -> Vec<HotPostSummary> {
    rows.into_iter()
        .map(
            |(id, school_id, rank, title, content, has_images, like_count, comment_count)| {
                HotPostSummary {
                    id,
                    school_id,
                    rank,
                    like_count,
                    comment_count,
                    display_label: crate::community::domain::post_text::display_label(
                        &title, &content, has_images,
                    ),
                }
            },
        )
        .collect()
}
pub(super) async fn settings(connection: &mut PgConnection, school: Uuid) -> Result<Settings> {
    let value: Option<sqlx::types::Json<Settings>> = sqlx::query_scalar(
        "SELECT to_jsonb(item)-'school_id' FROM school_hot_rankings item WHERE school_id=$1",
    )
    .bind(school)
    .fetch_optional(connection)
    .await?;
    Ok(value.map(|item| item.0).unwrap_or_default())
}

pub(super) async fn clock(connection: &mut PgConnection) -> Result<DateTime<Utc>> {
    Ok(sqlx::query_scalar("SELECT transaction_timestamp()")
        .fetch_one(connection)
        .await?)
}

pub(super) fn manual_ids(items: &[Recommendation], at: DateTime<Utc>) -> Vec<Uuid> {
    let mut active: Vec<_> = items
        .iter()
        .filter(|item| item.termination.is_none() && item.starts_at <= at && at < item.ends_at)
        .collect();
    active.sort_unstable_by_key(|item| (item.priority, item.id));
    active.into_iter().map(|item| item.post_id).collect()
}

pub(super) struct Ranking<'a> {
    pub school: Uuid,
    pub period: Period,
    pub at: DateTime<Utc>,
    pub observed_at: DateTime<Utc>,
    pub board_limit: u8,
    pub effective_limit: u8,
    pub manual: &'a [Uuid],
    pub viewer: Option<Uuid>,
}

impl Ranking<'_> {
    pub(super) async fn read(self, connection: &mut PgConnection) -> Result<Vec<HotPostSummary>> {
        if self.effective_limit == 0 {
            return Ok(Vec::new());
        }
        let policy = HotPostPolicy::default();
        let rows = sqlx::query_as(include_str!("hot_posts.sql"))
            .bind(self.school)
            .bind(self.at - self.period.window())
            .bind(self.at)
            .bind(policy.comment_weight)
            .bind(policy.offset_hours)
            .bind(policy.exponent)
            .bind(policy.minimum_engagement)
            .bind(i64::from(self.effective_limit))
            .bind(self.viewer)
            .bind(self.manual)
            .bind(i64::from(self.board_limit))
            .bind(self.observed_at)
            .fetch_all(connection)
            .await?;
        Ok(summaries(rows))
    }
}

impl Repository {
    pub async fn hot_posts(
        &self,
        actor: &Actor,
        school: Uuid,
        query: HotPostsQuery,
        _policy: HotPostPolicy,
    ) -> Result<HotPostsResult> {
        query.validate()?;
        self.read_hot_ranking(actor, school, None, Some(query.limit))
            .await
    }

    async fn read_hot_ranking(
        &self,
        actor: &Actor,
        school: Uuid,
        request: Option<PeriodRequest>,
        limit: Option<u8>,
    ) -> Result<HotPostsResult> {
        let mut transaction = self
            .0
            .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .await?;
        sqlx::query("SET LOCAL statement_timeout = '1500ms'")
            .execute(&mut *transaction)
            .await?;
        let fixed_period = match request {
            None | Some(PeriodRequest::Week) => Some(Period::Week.key()),
            Some(PeriodRequest::Month) => Some(Period::Month.key()),
            Some(PeriodRequest::Default) => None,
        };
        let (at, stored, manual): (_, Option<sqlx::types::Json<Settings>>, Vec<Uuid>) =
            sqlx::query_as(include_str!("hot_posts_context.sql"))
                .bind(school)
                .bind(fixed_period)
                .fetch_optional(&mut *transaction)
                .await?
                .ok_or(Error::SchoolUnavailable)?;
        let settings = stored.map(|item| item.0).unwrap_or_default();
        let requested = match request {
            None | Some(PeriodRequest::Week) => Some(Period::Week),
            Some(PeriodRequest::Month) => Some(Period::Month),
            Some(PeriodRequest::Default) => settings.default_period,
        };
        let enabled: Vec<_> = [Period::Week, Period::Month]
            .into_iter()
            .filter(|period| settings.enabled(*period))
            .collect();
        let period = requested.unwrap_or(Period::Week);
        let board_limit = settings.limit(period);
        let effective_limit = if requested.is_some_and(|period| settings.enabled(period)) {
            board_limit.min(limit.unwrap_or(board_limit))
        } else {
            0
        };
        let ranking = Ranking {
            school,
            period,
            at,
            observed_at: at,
            board_limit,
            effective_limit,
            manual: &manual,
            viewer: Some(actor.id),
        };
        let (items, ranked_at) = if effective_limit == 0 {
            (Vec::new(), at)
        } else {
            let key = RankingKey {
                school,
                period,
                revision: settings.revision,
                manual: manual.clone(),
            };
            let entry = self
                .1
                .try_get_with(key.clone(), async {
                    let items = Ranking {
                        effective_limit: CACHE_LIMIT,
                        viewer: None,
                        ..ranking
                    }
                    .read(&mut transaction)
                    .await?;
                    Ok::<_, Error>(Arc::new(CachedRanking {
                        at,
                        ids: items.into_iter().map(|item| item.id).collect(),
                    }))
                })
                .await
                .map_err(Arc::unwrap_or_clone)?;
            let items = if entry.ids.is_empty() {
                self.1.invalidate(&key).await;
                Vec::new()
            } else {
                entry.verify(&mut transaction, &ranking).await?
            };
            let needs_refill =
                items.len() < usize::from(effective_limit) && items.len() < entry.ids.len();
            if needs_refill {
                (ranking.read(&mut transaction).await?, at)
            } else {
                (items, entry.at)
            }
        };
        transaction.commit().await?;
        Ok(HotPostsResult {
            items,
            meta: HotPostsMeta {
                window_start: ranked_at - period.window(),
                window_end: ranked_at,
                ranked_at,
                validated_at: ranked_at,
                limit: limit.unwrap_or(board_limit),
                display: request.map(|_| DisplayMeta {
                    period: if enabled.is_empty() { None } else { requested },
                    default_period: settings.default_period,
                    enabled_periods: enabled,
                    effective_limit,
                }),
            },
        })
    }
}

impl HotRankingStore for Repository {
    async fn display_hot_posts(
        &self,
        actor: &Actor,
        school: Uuid,
        period: PeriodRequest,
        limit: Option<u8>,
    ) -> Result<HotPostsResult> {
        self.read_hot_ranking(actor, school, Some(period), limit)
            .await
    }

    async fn manage_hot_ranking(
        &self,
        actor: &Actor,
        school: Uuid,
        command: AdminCommand,
    ) -> Result<serde_json::Value> {
        super::hot_ranking_admin::execute(self, actor, school, command).await
    }
}
