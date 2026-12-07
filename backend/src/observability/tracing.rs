use tracing_subscriber::{EnvFilter, Layer, layer::SubscriberExt, util::SubscriberInitExt};

struct PoolTiming;

#[derive(Default)]
struct AcquireTime(Option<f64>);

impl tracing::field::Visit for AcquireTime {
    fn record_f64(&mut self, field: &tracing::field::Field, value: f64) {
        if field.name() == "acquired_after_secs" {
            self.0 = Some(value);
        }
    }

    fn record_debug(&mut self, _: &tracing::field::Field, _: &dyn std::fmt::Debug) {}
}

impl<Subscriber: tracing::Subscriber> Layer<Subscriber> for PoolTiming {
    fn on_event(
        &self,
        event: &tracing::Event<'_>,
        _: tracing_subscriber::layer::Context<'_, Subscriber>,
    ) {
        let mut timing = AcquireTime::default();
        event.record(&mut timing);
        if let Some(seconds) = timing.0 {
            metrics::histogram!("linjian_database_acquire_seconds").record(seconds);
            metrics::histogram!("linjian_database_acquire_workload_seconds", "workload" => super::database::workload().name()).record(seconds);
        }
    }
}

pub fn init() {
    let collect_pool =
        std::env::var_os("LINJIAN_METRICS_BIND_ADDR").is_some_and(|value| !value.is_empty());
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| {
        EnvFilter::new("linjian_api=info,embedded_postgres=info,tower_http=info")
    });
    tracing_subscriber::registry()
        .with(
            PoolTiming.with_filter(tracing_subscriber::filter::filter_fn(move |metadata| {
                collect_pool && metadata.target() == "sqlx::pool::acquire"
            })),
        )
        .with(tracing_subscriber::fmt::layer().json().with_filter(filter))
        .init();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sqlx_acquire_metrics_do_not_require_verbose_request_logging() {
        let recorder = metrics_exporter_prometheus::PrometheusBuilder::new().build_recorder();
        let handle = recorder.handle();
        let subscriber = tracing_subscriber::registry().with(PoolTiming.with_filter(
            tracing_subscriber::filter::filter_fn(|metadata| {
                metadata.target() == "sqlx::pool::acquire"
            }),
        ));
        metrics::with_local_recorder(&recorder, || {
            tracing::subscriber::with_default(subscriber, || {
                tracing::trace!(target: "sqlx::pool::acquire", acquired_after_secs = 0.025_f64, "acquired connection");
                tracing::trace!(target: "unrelated", acquired_after_secs = 9.0_f64, "ignored");
            });
        });
        let output = handle.render();
        assert!(
            output.contains("linjian_database_acquire_seconds_count 1"),
            "{output}"
        );
        assert!(
            output.contains("linjian_database_acquire_seconds_sum 0.025"),
            "{output}"
        );
    }
}
