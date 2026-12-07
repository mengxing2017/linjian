use std::{net::SocketAddr, time::Instant};

pub fn install() -> Result<(), Box<dyn std::error::Error>> {
    let Some(value) = crate::config::optional_env("LINJIAN_METRICS_BIND_ADDR")? else {
        return Ok(());
    };
    if value.is_empty() {
        return Ok(());
    }
    let address: SocketAddr = value.parse()?;
    if !address.ip().is_loopback() {
        return Err("LINJIAN_METRICS_BIND_ADDR must be a loopback address".into());
    }
    metrics_exporter_prometheus::PrometheusBuilder::new()
        .with_http_listener(address)
        .install()?;
    Ok(())
}

pub struct Stage {
    name: &'static str,
    started: Instant,
    workload: super::database::Workload,
}

pub fn http_finished(
    class: &'static str,
    route: &str,
    status: u16,
    outcome: &'static str,
    elapsed: std::time::Duration,
) {
    metrics::counter!("linjian_http_responses_total", "class" => class, "route" => route.to_owned(), "outcome" => outcome, "status" => status.to_string()).increment(1);
    metrics::histogram!("linjian_http_response_seconds", "class" => class, "route" => route.to_owned()).record(elapsed.as_secs_f64());
    if outcome == "complete" && (200..300).contains(&status) {
        metrics::histogram!("linjian_http_success_seconds", "class" => class, "route" => route.to_owned()).record(elapsed.as_secs_f64());
    }
}

impl Stage {
    pub fn new(name: &'static str) -> Self {
        Self {
            name,
            started: Instant::now(),
            workload: super::database::workload(),
        }
    }
}

impl Drop for Stage {
    fn drop(&mut self) {
        metrics::histogram!("linjian_database_stage_seconds", "stage" => self.name)
            .record(self.started.elapsed().as_secs_f64());
        metrics::histogram!("linjian_database_stage_workload_seconds", "stage" => self.name, "workload" => self.workload.name())
            .record(self.started.elapsed().as_secs_f64());
    }
}
