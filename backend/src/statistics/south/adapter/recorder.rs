use crate::{
    business::{Actor, Result},
    resources::{BackgroundJob, background_job},
    statistics::{domain::ActivityEvent, south::port::ActivityRecorder},
};
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
};
use uuid::Uuid;
#[derive(Clone)]
pub struct Recorder {
    inner: Arc<Inner>,
}
struct Inner {
    queue: Mutex<VecDeque<ActivityEvent>>,
    failures: AtomicU64,
    started: DateTime<Utc>,
    id: Uuid,
    capacity: usize,
    in_flight: AtomicUsize,
}

struct Batch {
    recorder: Recorder,
    events: Vec<ActivityEvent>,
    cutoff: DateTime<Utc>,
    failures: u64,
    drained: bool,
    settled: bool,
}

impl Batch {
    fn complete(mut self) {
        let _queue = self
            .recorder
            .inner
            .queue
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        self.recorder
            .inner
            .in_flight
            .fetch_sub(self.events.len(), Ordering::SeqCst);
        self.settled = true;
    }
}

impl Drop for Batch {
    fn drop(&mut self) {
        if !self.settled {
            let mut queue = self
                .recorder
                .inner
                .queue
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let count = self.events.len();
            for event in self.events.drain(..).rev() {
                queue.push_front(event);
            }
            self.recorder
                .inner
                .in_flight
                .fetch_sub(count, Ordering::SeqCst);
        }
    }
}
impl Default for Recorder {
    fn default() -> Self {
        Self::new(4096)
    }
}
impl Recorder {
    pub fn new(capacity: usize) -> Self {
        Self {
            inner: Arc::new(Inner {
                queue: Mutex::new(VecDeque::new()),
                failures: AtomicU64::new(0),
                started: Utc::now(),
                id: Uuid::new_v4(),
                capacity,
                in_flight: AtomicUsize::new(0),
            }),
        }
    }
    fn take_batch(&self, maximum: usize) -> Batch {
        let mut queue = self
            .inner
            .queue
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let count = queue.len().min(maximum);
        let drained = count == queue.len();
        let cutoff = if count < queue.len() {
            queue[count].occurred_at
        } else {
            Utc::now()
        };
        self.inner.in_flight.fetch_add(count, Ordering::SeqCst);
        metrics::histogram!("linjian_statistics_activity_batch_events").record(count as f64);
        Batch {
            recorder: self.clone(),
            events: queue.drain(..count).collect(),
            cutoff,
            failures: self.inner.failures.load(Ordering::SeqCst),
            drained,
            settled: false,
        }
    }

    pub fn record_queue_metrics(&self) {
        let queue = self
            .inner
            .queue
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        metrics::gauge!("linjian_statistics_activity_queue", "state" => "queued")
            .set(queue.len() as f64);
        metrics::gauge!("linjian_statistics_activity_queue", "state" => "in_flight")
            .set(self.inner.in_flight.load(Ordering::SeqCst) as f64);
        metrics::gauge!("linjian_statistics_activity_queued_oldest_seconds").set(
            queue
                .front()
                .map(|event| {
                    (Utc::now() - event.occurred_at).num_milliseconds().max(0) as f64 / 1000.0
                })
                .unwrap_or(0.0),
        );
        metrics::gauge!("linjian_statistics_activity_failure_sequence")
            .set(self.inner.failures.load(Ordering::SeqCst) as f64);
    }
    pub fn event(
        &self,
        a: &Actor,
        school: Option<Uuid>,
        kind: &str,
        id: Option<Uuid>,
        post_id: Option<Uuid>,
    ) {
        if a.is_admin_browser() {
            return;
        }
        self.record(ActivityEvent {
            post_id,
            event_id: id.unwrap_or_else(Uuid::new_v4),
            account_id: a.id,
            school_id: school,
            kind: kind.into(),
            occurred_at: Utc::now(),
        });
    }
    pub async fn run(
        &self,
        pool: PgPool,
        config: crate::statistics::config::Config,
        mut shutdown: tokio::sync::watch::Receiver<bool>,
    ) {
        let mut registered = false;
        let mut run_id = self.inner.id;
        let mut run_start = self.inner.started;
        let mut failure_baseline = 0;
        let mut maintenance_at = std::time::Instant::now() - std::time::Duration::from_secs(3600);
        loop {
            let draining = *shutdown.borrow();
            if !draining && maintenance_at.elapsed().as_secs() >= 60 {
                if maintain(&pool, &config).await.is_err() {
                    tracing::warn!("statistics maintenance failed");
                }
                maintenance_at = std::time::Instant::now();
            }
            if !registered {
                let registration = background_job(BackgroundJob::StatisticsRegistration, async {
                    sqlx::query("INSERT INTO statistics_activity_runs(id,started_at,sealed_at,heartbeat_at) VALUES($1,$2,$2,now())").bind(run_id).bind(run_start).execute(&pool).await?;
                    Ok(())
                }).await;
                if registration.is_ok() {
                    registered = true;
                } else {
                    self.inner.failures.fetch_add(1, Ordering::SeqCst);
                    tracing::warn!("statistics collector registration failed");
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    continue;
                }
            }
            let mut batch = None;
            let mut persisted = false;
            let mut closing = false;
            for _ in 0..3 {
                if background_job(BackgroundJob::StatisticsFlush, async {
                    let batch = batch.get_or_insert_with(|| self.take_batch(config.batch_size));
                    closing = draining && batch.drained;
                    self.flush(
                        &pool,
                        &batch.events,
                        batch.cutoff,
                        run_id,
                        batch.failures > failure_baseline,
                        closing,
                    )
                    .await
                })
                .await
                .is_ok()
                {
                    persisted = true;
                    break;
                }
                metrics::counter!("linjian_statistics_activity_flush_failures_total").increment(1);
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            if !persisted {
                self.inner.failures.fetch_add(1, Ordering::SeqCst);
                metrics::counter!("linjian_statistics_activity_dropped_total", "reason" => "flush_exhausted")
                    .increment(batch.as_ref().map_or(0, |batch| batch.events.len()) as u64);
                tracing::warn!("statistics activity persistence failed; coverage is incomplete");
            }
            let Some(batch) = batch else {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                continue;
            };
            let count = batch.events.len();
            let cutoff = batch.cutoff;
            let failures = batch.failures;
            let drained = batch.drained;
            batch.complete();
            if persisted && closing {
                return;
            }
            // Persist and close a failed interval before beginning a clean one. Failures
            // occurring after the queue cutoff remain visible through the sequence counter.
            if persisted
                && drained
                && failures > failure_baseline
                && background_job(BackgroundJob::StatisticsCoverage, async {
                    sqlx::query("UPDATE statistics_activity_runs SET closed_at=$2 WHERE id=$1")
                        .bind(run_id)
                        .bind(cutoff)
                        .execute(&pool)
                        .await?;
                    Ok(())
                })
                .await
                .is_ok()
            {
                run_id = Uuid::new_v4();
                run_start = cutoff;
                failure_baseline = failures;
                registered = false;
            }
            let backlog = self
                .inner
                .queue
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .len();
            tracing::debug!(
                queued = backlog,
                batch = count,
                persisted,
                "statistics collector progress"
            );
            self.record_queue_metrics();
            let delay = if persisted && backlog > 0 {
                std::time::Duration::from_millis(10)
            } else {
                std::time::Duration::from_secs(2)
            };
            if draining {
                tokio::time::sleep(delay).await;
            } else {
                tokio::select! {
                    _ = tokio::time::sleep(delay) => {},
                    _ = shutdown.changed() => {},
                }
            }
        }
    }
    async fn flush(
        &self,
        pool: &PgPool,
        events: &[ActivityEvent],
        cutoff: DateTime<Utc>,
        run_id: Uuid,
        failed: bool,
        closing: bool,
    ) -> Result<()> {
        let mut tx = crate::observability::database::begin(pool).await?;
        let _checkout = crate::observability::database::Checkout::new("statistics_flush");
        let _stage = crate::observability::performance::Stage::new("statistics_flush");
        sqlx::query("SET LOCAL statement_timeout='3s'")
            .execute(&mut *tx)
            .await?;
        let input = serde_json::Value::Array(events.iter().enumerate().map(|(position,event)| serde_json::json!({"position":position,"event_id":event.event_id,"account_id":event.account_id,"school_id":event.school_id,"kind":event.kind,"occurred_at":event.occurred_at,"post_id":event.post_id})).collect());
        sqlx::query("INSERT INTO statistics_activity_events(event_id,account_id,school_id,kind,occurred_at,post_id) SELECT DISTINCT ON (event_id) event_id,account_id,school_id,kind,occurred_at,post_id FROM jsonb_to_recordset($1) AS event(position bigint,event_id uuid,account_id uuid,school_id uuid,kind text,occurred_at timestamptz,post_id uuid) ORDER BY event_id,position ON CONFLICT DO NOTHING")
            .bind(&input).execute(&mut *tx).await?;
        let conflicts: i64 = sqlx::query_scalar("SELECT count(*) FROM jsonb_to_recordset($1) AS input(event_id uuid,account_id uuid,school_id uuid,kind text,post_id uuid) JOIN statistics_activity_events event USING(event_id) WHERE event.account_id IS DISTINCT FROM input.account_id OR event.school_id IS DISTINCT FROM input.school_id OR event.kind IS DISTINCT FROM input.kind OR event.post_id IS DISTINCT FROM input.post_id")
            .bind(&input).fetch_one(&mut *tx).await?;
        if conflicts > 0 {
            tracing::warn!(
                conflicts,
                "conflicting statistics activity identity rejected"
            );
        }
        sqlx::query("UPDATE statistics_activity_runs SET sealed_at=$2,heartbeat_at=now(),failed=failed OR $3,closed_at=CASE WHEN $4 THEN $2 ELSE closed_at END WHERE id=$1").bind(run_id).bind(cutoff).bind(failed).bind(closing).execute(&mut *tx).await?;
        crate::observability::database::commit(tx).await?;
        Ok(())
    }
}
impl ActivityRecorder for Recorder {
    fn record(&self, mut event: ActivityEvent) {
        let mut queue = self.inner.queue.lock().unwrap_or_else(|e| e.into_inner());
        if queue.len() + self.inner.in_flight.load(Ordering::SeqCst) >= self.inner.capacity {
            self.inner.failures.fetch_add(1, Ordering::SeqCst);
            metrics::counter!("linjian_statistics_activity_dropped_total", "reason" => "capacity")
                .increment(1);
            tracing::warn!("statistics activity queue full; coverage is incomplete");
            return;
        }
        event.occurred_at = Utc::now();
        queue.push_back(event);
    }
}
async fn maintain(pool: &PgPool, c: &crate::statistics::config::Config) -> Result<()> {
    background_job(BackgroundJob::StatisticsMaintenance, async {
        if let Some(start) = c.activity_complete_from {
            let family = "activity";
            sqlx::query("INSERT INTO statistics_coverage(id,family,start_at,status,reason) SELECT $1,$2,$3,'complete','operator_verified' WHERE NOT EXISTS(SELECT 1 FROM statistics_coverage WHERE family=$2 AND start_at=$3 AND reason='operator_verified')").bind(Uuid::new_v4()).bind(family).bind(start).execute(pool).await?;
        }
        sqlx::query("DELETE FROM statistics_snapshots WHERE id IN (SELECT id FROM statistics_snapshots WHERE expires_at<now() ORDER BY expires_at LIMIT 1000 FOR UPDATE SKIP LOCKED)")
            .execute(pool).await?;
        Ok(())
    }).await?;
    let cutoff: chrono::DateTime<Utc> = background_job(BackgroundJob::StatisticsMaintenance, async {
        Ok(sqlx::query_scalar("SELECT date_trunc('month',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' - make_interval(months=>$1)").bind(c.retention_months).fetch_one(pool).await?)
    }).await?;
    for _ in 0..5 {
        let deleted = background_job(BackgroundJob::StatisticsMaintenance, async {
            Ok(sqlx::query("DELETE FROM statistics_activity_events WHERE event_id IN (SELECT event_id FROM statistics_activity_events WHERE occurred_at<$1 ORDER BY occurred_at LIMIT 10000 FOR UPDATE SKIP LOCKED)").bind(cutoff).execute(pool).await?.rows_affected())
        }).await?;
        if deleted < 10000 {
            break;
        }
        tokio::task::yield_now().await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event() -> ActivityEvent {
        ActivityEvent {
            post_id: None,
            event_id: Uuid::new_v4(),
            account_id: Uuid::new_v4(),
            school_id: None,
            kind: "login".into(),
            occurred_at: Utc::now(),
        }
    }

    #[test]
    fn cancelled_batch_restores_events_in_order_without_exceeding_capacity() {
        let recorder = Recorder::new(3);
        recorder.record(event());
        recorder.record(event());
        let batch = recorder.take_batch(2);
        let ids: Vec<_> = batch.events.iter().map(|event| event.event_id).collect();
        recorder.record(event());
        recorder.record(event());
        assert_eq!(recorder.inner.failures.load(Ordering::SeqCst), 1);
        assert_eq!(recorder.inner.in_flight.load(Ordering::SeqCst), 2);
        drop(batch);
        let queue = recorder.inner.queue.lock().unwrap();
        assert_eq!(queue.len(), 3);
        assert_eq!(queue[0].event_id, ids[0]);
        assert_eq!(queue[1].event_id, ids[1]);
        assert_eq!(recorder.inner.in_flight.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn completed_batch_releases_its_reserved_capacity_once() {
        let recorder = Recorder::new(2);
        recorder.record(event());
        let batch = recorder.take_batch(1);
        assert_eq!(recorder.inner.in_flight.load(Ordering::SeqCst), 1);
        batch.complete();
        recorder.record(event());
        recorder.record(event());
        assert_eq!(recorder.inner.queue.lock().unwrap().len(), 2);
        assert_eq!(recorder.inner.in_flight.load(Ordering::SeqCst), 0);
        assert_eq!(recorder.inner.failures.load(Ordering::SeqCst), 0);
    }
    #[test]
    fn overflow_is_bounded_and_marks_gap() {
        let r = Recorder::new(1);
        for _ in 0..2 {
            r.record(ActivityEvent {
                post_id: None,
                event_id: Uuid::new_v4(),
                account_id: Uuid::new_v4(),
                school_id: None,
                kind: "login".into(),
                occurred_at: Utc::now(),
            });
        }
        assert_eq!(r.inner.queue.lock().unwrap().len(), 1);
        assert_eq!(r.inner.failures.load(Ordering::SeqCst), 1);
    }
}
