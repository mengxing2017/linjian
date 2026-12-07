use super::*;
use std::sync::Mutex;

fn total(counts: &Counts) -> u64 {
    counts
        .0
        .iter()
        .map(|count| count.load(Ordering::Relaxed))
        .sum()
}

#[test]
fn concurrent_rejections_are_counted_exactly_and_unsupported_keys_are_bounded() {
    let counts = Arc::new(Counts::default());
    let threads: Vec<_> = (0..16)
        .map(|_| {
            let counts = counts.clone();
            std::thread::spawn(move || {
                for _ in 0..5000 {
                    counts.record("resource", "file_io", "active_full");
                    counts.record("http_admission", "unknown-path", "unknown-reason");
                }
            })
        })
        .collect();
    for thread in threads {
        thread.join().unwrap();
    }
    assert_eq!(total(&counts), 160_000);
    let nonempty = counts
        .0
        .iter()
        .filter(|count| count.load(Ordering::Relaxed) > 0)
        .count();
    assert_eq!(nonempty, 2);
    let summaries = Windows::new().collect(&counts, Instant::now(), false);
    assert_eq!(summaries.len(), 2);
    assert_eq!(
        summaries
            .iter()
            .map(|summary| summary.rejected_total)
            .sum::<u64>(),
        total(&counts)
    );
}

#[tokio::test(start_paused = true)]
async fn windows_bound_output_and_keep_recovery_and_shutdown_tails() {
    let counts = Counts::default();
    let mut windows = Windows::new();
    assert!(windows.collect(&counts, Instant::now(), false).is_empty());
    for _ in 0..10_000 {
        counts.record("resource", "file_io", "active_full");
    }
    tokio::time::advance(Duration::from_secs(1)).await;
    let first = windows.collect(&counts, Instant::now(), false);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0].phase, "started");
    assert_eq!(first[0].rejected_total, 10_000);
    windows.commit(&first, Instant::now());
    for _ in 0..9 {
        counts.record("resource", "file_io", "active_full");
        tokio::time::advance(Duration::from_secs(1)).await;
        assert!(windows.collect(&counts, Instant::now(), false).is_empty());
    }
    counts.record("resource", "file_io", "active_full");
    tokio::time::advance(Duration::from_secs(1)).await;
    let ongoing = windows.collect(&counts, Instant::now(), false);
    assert_eq!(ongoing[0].phase, "ongoing");
    assert_eq!(ongoing[0].rejected_total - ongoing[0].from_total, 10);
    windows.commit(&ongoing, Instant::now());
    tokio::time::advance(WINDOW).await;
    let recovery = windows.collect(&counts, Instant::now(), false);
    assert_eq!(recovery[0].phase, "recovered");
    assert_eq!(recovery[0].rejected_total - recovery[0].from_total, 0);
    windows.commit(&recovery, Instant::now());
    tokio::time::advance(WINDOW).await;
    assert!(windows.collect(&counts, Instant::now(), false).is_empty());
    counts.record("resource", "file_io", "active_full");
    let restarted = windows.collect(&counts, Instant::now(), false);
    assert_eq!(restarted[0].phase, "started");
    windows.commit(&restarted, Instant::now());
    counts.record("resource", "file_io", "active_full");
    assert!(windows.collect(&counts, Instant::now(), false).is_empty());
    let tail = windows.collect(&counts, Instant::now(), true);
    assert_eq!(tail[0].phase, "shutdown");
    assert_eq!(tail[0].rejected_total - tail[0].from_total, 1);
    windows.commit(&tail, Instant::now());
    assert!(windows.collect(&counts, Instant::now(), true).is_empty());
}

#[tokio::test]
async fn events_recorded_after_a_snapshot_stay_pending_until_the_next_summary() {
    let counts = Counts::default();
    let mut windows = Windows::new();
    counts.record("http_admission", "write", "resident_full");
    let first = windows.collect(&counts, Instant::now(), false);
    counts.record("http_admission", "write", "resident_full");
    windows.commit(&first, Instant::now());
    let tail = windows.collect(&counts, Instant::now(), true);
    assert_eq!(tail[0].from_total, 1);
    assert_eq!(tail[0].rejected_total, 2);
}

#[tokio::test]
async fn failed_delivery_is_not_committed() {
    let counts = Counts::default();
    let mut windows = Windows::new();
    counts.record("resource", "file_io", "queue_timeout");
    let first = windows.collect(&counts, Instant::now(), false);
    let retry = windows.collect(&counts, Instant::now(), true);
    assert_eq!(first[0].from_total, retry[0].from_total);
    assert_eq!(first[0].rejected_total, retry[0].rejected_total);
}

#[tokio::test]
async fn worker_shutdown_flushes_without_a_metrics_exporter_or_startup_delay() {
    let counts = Arc::new(Counts::default());
    let delivered = Arc::new(Mutex::new(Vec::new()));
    let output = delivered.clone();
    let worker = Worker::spawn(
        counts.clone(),
        Arc::new(move |summaries| {
            output.lock().unwrap().extend_from_slice(summaries);
        }),
        None,
    );
    counts.record("resource", "operations_report", "active_full");
    worker.shutdown().await.unwrap();
    let delivered = delivered.lock().unwrap();
    assert_eq!(delivered.len(), 1);
    assert_eq!(delivered[0].rejected_total, 1);
    assert_eq!(delivered[0].phase, "shutdown");
}

#[tokio::test]
async fn sequential_workers_resume_without_recounting_previously_reported_events() {
    let counts = Arc::new(Counts::default());
    let delivered = Arc::new(Mutex::new(Vec::new()));
    for _ in 0..2 {
        let output = delivered.clone();
        let worker = Worker::spawn(
            counts.clone(),
            Arc::new(move |summaries| {
                output.lock().unwrap().extend_from_slice(summaries);
            }),
            None,
        );
        counts.record("resource", "file_io", "active_full");
        worker.shutdown().await.unwrap();
    }
    let delivered = delivered.lock().unwrap();
    assert_eq!(delivered.len(), 2);
    assert_eq!(delivered[1].from_total, 1);
    assert_eq!(delivered[1].rejected_total, 2);
}

#[tokio::test]
async fn production_registration_starts_only_one_worker() {
    let worker = start().unwrap();
    assert!(start().is_none());
    worker.shutdown().await.unwrap();
    let worker = start().unwrap();
    worker.shutdown().await.unwrap();
}

#[tokio::test]
async fn slow_output_has_one_writer_and_does_not_block_rejection_recording() {
    let counts = Arc::new(Counts::default());
    let (started, waiting) = oneshot::channel();
    let started = Mutex::new(Some(started));
    let (release, blocked) = std::sync::mpsc::channel();
    let blocked = Mutex::new(blocked);
    let writes = Arc::new(AtomicU64::new(0));
    let seen_writes = writes.clone();
    let worker = Worker::spawn(
        counts.clone(),
        Arc::new(move |_| {
            seen_writes.fetch_add(1, Ordering::Relaxed);
            if let Some(started) = started.lock().unwrap().take() {
                let _ = started.send(());
                blocked.lock().unwrap().recv().unwrap();
            }
        }),
        None,
    );
    counts.record("resource", "file_io", "active_full");
    tokio::time::timeout(Duration::from_secs(10), waiting)
        .await
        .unwrap()
        .unwrap();
    for _ in 0..50_000 {
        counts.record("resource", "file_io", "active_full");
    }
    assert_eq!(total(&counts), 50_001);
    assert_eq!(writes.load(Ordering::Relaxed), 1);
    release.send(()).unwrap();
    worker.shutdown().await.unwrap();
    assert_eq!(writes.load(Ordering::Relaxed), 2);
}

#[tokio::test]
async fn writer_panic_is_visible_to_the_owner_without_restart_loops() {
    let counts = Arc::new(Counts::default());
    let worker = Worker::spawn(counts.clone(), Arc::new(|_| panic!("broken sink")), None);
    counts.record("resource", "file_io", "active_full");
    assert!(worker.shutdown().await.is_err());
    assert_eq!(total(&counts), 1);
}

#[tokio::test]
async fn shutdown_also_flushes_events_that_arrive_during_the_final_write() {
    let counts = Arc::new(Counts::default());
    let writer_counts = counts.clone();
    let delivered = Arc::new(Mutex::new(Vec::new()));
    let output = delivered.clone();
    let first = AtomicBool::new(true);
    let worker = Worker::spawn(
        counts.clone(),
        Arc::new(move |summaries| {
            output.lock().unwrap().extend_from_slice(summaries);
            if first.swap(false, Ordering::Relaxed) {
                writer_counts.record("resource", "file_io", "active_full");
            }
        }),
        None,
    );
    counts.record("resource", "file_io", "active_full");
    worker.shutdown().await.unwrap();
    let delivered = delivered.lock().unwrap();
    assert_eq!(delivered.len(), 2);
    assert_eq!(
        delivered
            .iter()
            .map(|summary| summary.rejected_total - summary.from_total)
            .sum::<u64>(),
        2
    );
}

#[test]
fn summaries_are_visible_at_warn_and_contain_only_bounded_fields() {
    #[derive(Clone, Default)]
    struct Log(Arc<Mutex<Vec<u8>>>);
    impl std::io::Write for Log {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let log = Log::default();
    let writer = log.clone();
    let subscriber = tracing_subscriber::fmt()
        .json()
        .without_time()
        .with_max_level(tracing::Level::WARN)
        .with_writer(move || writer.clone())
        .finish();
    let counts = Counts::default();
    counts.record(
        "http_admission",
        "sensitive-school/request?secret=token",
        "secret",
    );
    tracing::subscriber::with_default(subscriber, || {
        for summary in Windows::new().collect(&counts, Instant::now(), false) {
            summary.emit();
        }
    });
    let bytes = log.0.lock().unwrap();
    let value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(value["level"], "WARN");
    assert_eq!(value["fields"]["category"], "other");
    assert_eq!(value["fields"]["reason"], "other");
    assert_eq!(value["fields"]["rejected_delta"], 1);
    assert!(!String::from_utf8_lossy(&bytes).contains("secret"));
}
