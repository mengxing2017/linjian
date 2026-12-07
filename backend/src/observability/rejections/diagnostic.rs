use super::*;
use serde_json::json;
use std::sync::Mutex;

#[derive(Clone, Default)]
struct Bytes(Arc<Mutex<(usize, usize)>>);

impl std::io::Write for Bytes {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        let mut totals = self.0.lock().unwrap();
        totals.0 += bytes.len();
        totals.1 += bytes.iter().filter(|byte| **byte == b'\n').count();
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[test]
#[ignore = "manual logging microdiagnostic; requires LINJIAN_PERF_ENABLED=1"]
fn rejection_logging_diagnostic() {
    assert_eq!(std::env::var("LINJIAN_PERF_ENABLED").as_deref(), Ok("1"));
    let iterations = 100_000_u64;
    let mut results = Vec::new();
    for round in 0..6 {
        let modes = if round % 2 == 0 {
            [
                "current_warn",
                "current_debug",
                "aggregated_warn",
                "aggregated_debug",
            ]
        } else {
            [
                "aggregated_debug",
                "aggregated_warn",
                "current_debug",
                "current_warn",
            ]
        };
        for mode in modes {
            let output = Bytes::default();
            let writer = output.clone();
            let debug = mode.ends_with("debug");
            let aggregated = mode.starts_with("aggregated");
            let subscriber = tracing_subscriber::fmt()
                .json()
                .without_time()
                .with_max_level(if debug {
                    tracing::Level::DEBUG
                } else {
                    tracing::Level::WARN
                })
                .with_writer(move || writer.clone())
                .finish();
            let counts = Counts::default();
            let legacy_count = AtomicU64::new(0);
            let started = std::time::Instant::now();
            tracing::subscriber::with_default(subscriber, || {
                for _ in 0..iterations {
                    metrics::counter!("linjian_resource_rejections_total", "resource" => "file_io", "reason" => "active_full").increment(1);
                    if aggregated {
                        counts.record("resource", "file_io", "active_full");
                    } else {
                        legacy_count.fetch_add(1, Ordering::Relaxed);
                        tracing::debug!(operation = "file_io", "resource admission rejected");
                    }
                }
                if aggregated {
                    for summary in Windows::new().collect(&counts, Instant::now(), true) {
                        summary.emit();
                    }
                }
            });
            let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
            let rejected = if aggregated {
                counts
                    .0
                    .iter()
                    .map(|count| count.load(Ordering::Relaxed))
                    .sum()
            } else {
                legacy_count.load(Ordering::Relaxed)
            };
            assert_eq!(rejected, iterations);
            let output = output.0.lock().unwrap();
            assert_eq!(
                output.1,
                if aggregated {
                    1
                } else if debug {
                    iterations as usize
                } else {
                    0
                }
            );
            if round > 0 {
                results.push(json!({"round":round,"mode":mode,"rejections":rejected,
                    "elapsed_ms":elapsed_ms,"json_bytes":output.0,"events":output.1}));
            }
        }
    }
    println!(
        "P05_LOG_DIAGNOSTIC {}",
        json!({
            "boundary":"in-process logging kernel with a counting memory writer; no HTTP, disk I/O, database or capacity assertion",
            "profile":if cfg!(debug_assertions) {"debug"} else {"release"},
            "warmup_rounds":1,"measured_rounds":5,"samples":results
        })
    );
}
