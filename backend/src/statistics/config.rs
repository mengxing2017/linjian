use chrono::{DateTime, Utc};
#[derive(Clone, Debug)]
pub struct Config {
    pub concurrency: usize,
    pub timeout_ms: u64,
    pub queue_capacity: usize,
    pub batch_size: usize,
    pub snapshot_seconds: i64,
    pub retention_months: i32,
    pub activity_complete_from: Option<DateTime<Utc>>,
}
impl Default for Config {
    fn default() -> Self {
        Self {
            concurrency: 2,
            timeout_ms: 15000,
            queue_capacity: 4096,
            batch_size: 256,
            snapshot_seconds: 600,
            retention_months: 25,
            activity_complete_from: None,
        }
    }
}
impl Config {
    pub fn from_env() -> Result<Self, String> {
        fn number(name: &str, default: u64, min: u64, max: u64) -> Result<u64, String> {
            let key = format!("LINJIAN_STATISTICS_{name}");
            let n = match crate::config::optional_env(&key)? {
                Some(s) => s
                    .parse::<u64>()
                    .map_err(|_| format!("{key} must be an integer"))?,
                None => default,
            };
            if !(min..=max).contains(&n) {
                return Err(format!("{key} must be between {min} and {max}"));
            }
            Ok(n)
        }
        fn timestamp(name: &str) -> Result<Option<DateTime<Utc>>, String> {
            let key = format!("LINJIAN_STATISTICS_{name}_COMPLETE_FROM");
            crate::config::optional_env(&key)?
                .filter(|s| !s.trim().is_empty())
                .map(|s| {
                    s.parse::<DateTime<Utc>>()
                        .map_err(|_| format!("{key} must be an RFC3339 timestamp"))
                })
                .transpose()
        }
        let c = Self {
            concurrency: number("CONCURRENCY", 2, 1, 8)? as usize,
            timeout_ms: number("TIMEOUT_MS", 15000, 1000, 60000)?,
            queue_capacity: number("QUEUE_CAPACITY", 4096, 1, 100000)? as usize,
            batch_size: number("BATCH_SIZE", 256, 1, 10000)? as usize,
            snapshot_seconds: number("SNAPSHOT_SECONDS", 600, 60, 3600)? as i64,
            retention_months: number("RETENTION_MONTHS", 25, 25, 120)? as i32,
            activity_complete_from: timestamp("ACTIVITY")?,
        };
        if let Some(t) = c.activity_complete_from
            && t > Utc::now()
        {
            return Err("LINJIAN_STATISTICS_ACTIVITY_COMPLETE_FROM cannot be in the future".into());
        }
        Ok(c)
    }
}
