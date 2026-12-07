use std::sync::{
    Arc, OnceLock,
    atomic::{AtomicBool, AtomicU64, Ordering},
};
use tokio::{
    sync::oneshot,
    task::{JoinError, JoinHandle},
    time::{Duration, Instant, MissedTickBehavior},
};

const RESOURCES: &[&str] = &[
    "http_request",
    "http_upload",
    "http_media_workflow",
    "http_login",
    "http_heavy",
    "table_import",
    "file_io",
    "operations_report",
    "background_job",
    "other",
];
const RESOURCE_REASONS: &[&str] = &["active_full", "queue_timeout", "other"];
const CLASSES: &[&str] = &["read", "write", "login", "media", "other"];
const HTTP_REASONS: &[&str] = &[
    "active_full",
    "upload_full",
    "heavy_full",
    "resident_full",
    "buffer_full",
    "queue_timeout",
    "other",
];
const RESOURCE_KEYS: usize = RESOURCES.len() * RESOURCE_REASONS.len();
const KEY_COUNT: usize = RESOURCE_KEYS + CLASSES.len() * HTTP_REASONS.len();
const WINDOW: Duration = Duration::from_secs(10);
static RUNNING: AtomicBool = AtomicBool::new(false);

struct Counts([AtomicU64; KEY_COUNT], [AtomicU64; KEY_COUNT]);

impl Default for Counts {
    fn default() -> Self {
        Self(
            std::array::from_fn(|_| AtomicU64::new(0)),
            std::array::from_fn(|_| AtomicU64::new(0)),
        )
    }
}

fn classify(values: &[&str], value: &str) -> (usize, bool) {
    values
        .iter()
        .position(|candidate| *candidate == value)
        .map(|index| (index, false))
        .unwrap_or((values.len() - 1, true))
}

impl Counts {
    fn record(&self, source: &'static str, category: &str, reason: &str) {
        let (categories, reasons, offset) = if source == "resource" {
            (RESOURCES, RESOURCE_REASONS, 0)
        } else {
            (CLASSES, HTTP_REASONS, RESOURCE_KEYS)
        };
        let (category, missing_category) = classify(categories, category);
        let (reason, missing_reason) = classify(reasons, reason);
        self.0[offset + category * reasons.len() + reason].fetch_add(1, Ordering::Relaxed);
        if missing_category || missing_reason {
            metrics::counter!("linjian_rejection_classification_missing_total", "source" => source)
                .increment(1);
        }
    }
}

fn counts() -> &'static Arc<Counts> {
    static COUNTS: OnceLock<Arc<Counts>> = OnceLock::new();
    COUNTS.get_or_init(|| Arc::new(Counts::default()))
}

pub fn resource(category: &'static str, reason: &'static str) {
    counts().record("resource", category, reason);
}

pub fn admission(class: &'static str, reason: &'static str) {
    counts().record("http_admission", class, reason);
}

#[derive(Clone, Debug)]
struct Summary {
    key: usize,
    from_total: u64,
    rejected_total: u64,
    window_ms: u64,
    phase: &'static str,
}

impl Summary {
    fn emit(&self) {
        let (source, category, reason) = if self.key < RESOURCE_KEYS {
            (
                "resource",
                RESOURCES[self.key / RESOURCE_REASONS.len()],
                RESOURCE_REASONS[self.key % RESOURCE_REASONS.len()],
            )
        } else {
            let key = self.key - RESOURCE_KEYS;
            (
                "http_admission",
                CLASSES[key / HTTP_REASONS.len()],
                HTTP_REASONS[key % HTTP_REASONS.len()],
            )
        };
        tracing::warn!(
            source,
            category,
            reason,
            phase = self.phase,
            from_total = self.from_total,
            rejected_delta = self.rejected_total - self.from_total,
            rejected_total = self.rejected_total,
            window_ms = self.window_ms,
            "resource rejection summary"
        );
    }
}

struct Window {
    reported: u64,
    observed: u64,
    last_output: Option<Instant>,
    active: bool,
}

struct Windows {
    started: Instant,
    keys: [Window; KEY_COUNT],
}

impl Windows {
    fn new() -> Self {
        Self {
            started: Instant::now(),
            keys: std::array::from_fn(|_| Window {
                reported: 0,
                observed: 0,
                last_output: None,
                active: false,
            }),
        }
    }

    fn resume(counts: &Counts) -> Self {
        let mut windows = Self::new();
        for (key, window) in windows.keys.iter_mut().enumerate() {
            window.reported = counts.1[key].load(Ordering::Relaxed);
            window.observed = window.reported;
        }
        windows
    }

    fn collect(&mut self, counts: &Counts, now: Instant, shutdown: bool) -> Vec<Summary> {
        let mut summaries = Vec::new();
        let mut pending = 0_u64;
        for (key, window) in self.keys.iter_mut().enumerate() {
            let total = counts.0[key].load(Ordering::Relaxed);
            pending += total - window.reported;
            let due = shutdown
                || window
                    .last_output
                    .is_none_or(|last| now.duration_since(last) >= WINDOW);
            if due && (total > window.reported || (window.active && !shutdown)) {
                let phase = if shutdown {
                    "shutdown"
                } else if !window.active {
                    "started"
                } else if total == window.observed {
                    "recovered"
                } else {
                    "ongoing"
                };
                summaries.push(Summary {
                    key,
                    from_total: window.reported,
                    rejected_total: total,
                    window_ms: now
                        .duration_since(window.last_output.unwrap_or(self.started))
                        .as_millis()
                        .min(u64::MAX as u128) as u64,
                    phase,
                });
            }
            window.observed = total;
        }
        metrics::gauge!("linjian_rejection_summary_pending").set(pending as f64);
        summaries
    }

    fn commit(&mut self, summaries: &[Summary], now: Instant) {
        for summary in summaries {
            let window = &mut self.keys[summary.key];
            window.reported = summary.rejected_total;
            window.last_output = Some(now);
            window.active = !matches!(summary.phase, "recovered" | "shutdown");
        }
    }

    fn pending(&self, counts: &Counts) -> u64 {
        self.keys
            .iter()
            .enumerate()
            .map(|(key, window)| counts.0[key].load(Ordering::Relaxed) - window.reported)
            .sum()
    }

    fn record_pending(&self, counts: &Counts) {
        metrics::gauge!("linjian_rejection_summary_pending").set(self.pending(counts) as f64);
    }
}

type Sink = Arc<dyn Fn(&[Summary]) + Send + Sync>;

struct Registration;

impl Drop for Registration {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::Release);
    }
}

struct Health;

impl Drop for Health {
    fn drop(&mut self) {
        metrics::gauge!("linjian_rejection_summary_worker_up").set(0.0);
    }
}

pub struct Worker {
    stop: oneshot::Sender<()>,
    task: JoinHandle<Result<(), JoinError>>,
}

impl Worker {
    fn spawn(counts: Arc<Counts>, sink: Sink, registration: Option<Registration>) -> Self {
        let (stop, mut stopped) = oneshot::channel();
        let dispatch = tracing::dispatcher::get_default(Clone::clone);
        let task = tokio::spawn(async move {
            let _registration = registration;
            let _health = Health;
            let mut windows = Windows::resume(&counts);
            let mut interval = tokio::time::interval_at(
                Instant::now() + Duration::from_secs(1),
                Duration::from_secs(1),
            );
            interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
            metrics::gauge!("linjian_rejection_summary_worker_up").set(1.0);
            let mut shutdown = false;
            loop {
                if !shutdown {
                    shutdown = tokio::select! {
                    biased;
                    _ = &mut stopped => true,
                    _ = interval.tick() => false,
                    };
                }
                let summaries = windows.collect(&counts, Instant::now(), shutdown);
                if !summaries.is_empty() {
                    let writer = sink.clone();
                    let writer_dispatch = dispatch.clone();
                    let write = tokio::task::spawn_blocking(move || {
                        tracing::dispatcher::with_default(&writer_dispatch, || writer(&summaries));
                        summaries
                    })
                    .await;
                    match write {
                        Ok(summaries) => {
                            windows.commit(&summaries, Instant::now());
                            for summary in &summaries {
                                counts.1[summary.key]
                                    .store(summary.rejected_total, Ordering::Relaxed);
                            }
                            windows.record_pending(&counts);
                            metrics::counter!("linjian_rejection_summaries_total")
                                .increment(summaries.len() as u64);
                        }
                        Err(error) => {
                            metrics::counter!("linjian_rejection_summary_failures_total")
                                .increment(1);
                            metrics::gauge!("linjian_rejection_summary_worker_up").set(0.0);
                            return Err(error);
                        }
                    }
                }
                if shutdown && windows.pending(&counts) == 0 {
                    metrics::gauge!("linjian_rejection_summary_worker_up").set(0.0);
                    return Ok(());
                }
            }
        });
        Self { stop, task }
    }

    pub async fn shutdown(self) -> Result<(), JoinError> {
        let Self { stop, task } = self;
        let _ = stop.send(());
        task.await?
    }
}

pub fn start() -> Option<Worker> {
    if RUNNING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return None;
    }
    Some(Worker::spawn(
        counts().clone(),
        Arc::new(|summaries| summaries.iter().for_each(Summary::emit)),
        Some(Registration),
    ))
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod diagnostic;
