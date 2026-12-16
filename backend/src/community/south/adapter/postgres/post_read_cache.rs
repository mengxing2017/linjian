mod disk;

use crate::business::{Error, Result};
use chrono::{DateTime, Utc};
use moka::{Expiry, future::Cache as Memory};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    future::Future,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::{Semaphore, SemaphorePermit};
use uuid::Uuid;

#[derive(Clone, Default)]
pub enum Settings {
    #[default]
    Off,
    Memory {
        detail: bool,
    },
    Hybrid {
        detail: bool,
        dir: PathBuf,
        namespace: String,
    },
}

impl Settings {
    pub fn from_env(storage_root: &Path, store_id: Uuid) -> std::result::Result<Self, String> {
        Self::parse(storage_root, store_id, crate::config::optional_env)
    }

    fn parse(
        storage_root: &Path,
        store_id: Uuid,
        read: impl Fn(&str) -> std::result::Result<Option<String>, String>,
    ) -> std::result::Result<Self, String> {
        let mode = read("LINJIAN_POST_CACHE_MODE")?;
        let detail = match read("LINJIAN_POST_CACHE_DETAIL")?
            .as_deref()
            .unwrap_or("false")
        {
            "true" => true,
            "false" => false,
            _ => return Err("LINJIAN_POST_CACHE_DETAIL must be true or false".into()),
        };
        match mode.as_deref().unwrap_or("hybrid") {
            "off" => Ok(Self::Off),
            "memory" => Ok(Self::Memory { detail }),
            "hybrid" => {
                let dir = read("LINJIAN_POST_CACHE_DIR")?
                    .map(PathBuf::from)
                    .unwrap_or_else(|| storage_root.join(".post-cache"));
                if !dir.is_absolute() {
                    return Err(
                        "LINJIAN_POST_CACHE_DIR must be an absolute path in hybrid mode".into(),
                    );
                }
                let namespace =
                    read("LINJIAN_POST_CACHE_NAMESPACE")?.unwrap_or_else(|| store_id.to_string());
                if namespace.trim().is_empty() || namespace.len() > 128 {
                    return Err(
                        "LINJIAN_POST_CACHE_NAMESPACE must be 1–128 bytes in hybrid mode".into(),
                    );
                }
                Ok(Self::Hybrid {
                    detail,
                    dir,
                    namespace,
                })
            }
            _ => Err("LINJIAN_POST_CACHE_MODE must be off, memory or hybrid".into()),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq, Serialize, Deserialize)]
pub(super) enum Projection {
    FirstPage,
    Detail(Uuid),
}

impl Projection {
    pub fn label(self) -> &'static str {
        match self {
            Self::FirstPage => "summary",
            Self::Detail(_) => "detail",
        }
    }

    pub fn ttl(self) -> chrono::TimeDelta {
        chrono::TimeDelta::seconds(match self {
            Self::FirstPage => 10,
            Self::Detail(_) => 30,
        })
    }
}

#[derive(Clone, Debug, Eq, Hash, PartialEq, Serialize, Deserialize)]
pub(super) struct Key {
    pub school: Uuid,
    pub version: Uuid,
    pub projection: Projection,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Entry {
    pub created: DateTime<Utc>,
    pub expires: DateTime<Utc>,
    pub rows: Vec<Value>,
}

#[derive(Clone)]
pub(super) enum Loaded {
    Found { entry: Arc<Entry>, weight: u32 },
    Missing,
    Changed,
    Failed(Error),
}

struct Expiration;

impl Expiry<Key, Loaded> for Expiration {
    fn expire_after_create(&self, _: &Key, value: &Loaded, _: Instant) -> Option<Duration> {
        Some(match value {
            Loaded::Found { entry, .. } => {
                (entry.expires - Utc::now()).to_std().unwrap_or_default()
            }
            Loaded::Missing | Loaded::Changed | Loaded::Failed(_) => Duration::from_millis(250),
        })
    }
}

#[derive(Clone)]
pub(super) struct Cache {
    summary: Memory<Key, Loaded>,
    detail: Option<Memory<Key, Loaded>>,
    disk: Option<disk::Disk>,
    permits: Arc<Semaphore>,
}

impl Cache {
    pub fn new(settings: Settings) -> Option<Self> {
        let (detail, disk) = match settings {
            Settings::Off => return None,
            Settings::Memory { detail } => (detail, None),
            Settings::Hybrid {
                detail,
                dir,
                namespace,
            } => {
                let disk = disk::Disk::open(&dir, namespace).inspect_err(|error| {
                    tracing::warn!(%error, "post disk cache unavailable; using memory");
                    metrics::counter!("linjian_post_cache_disk_errors_total", "operation" => "open").increment(1);
                }).ok();
                (detail, disk)
            }
        };
        let memory = |mib: u64| {
            Memory::builder()
                .max_capacity(mib * 1024 * 1024)
                .weigher(|_: &Key, value: &Loaded| match value {
                    Loaded::Found { weight, .. } => *weight,
                    _ => 256,
                })
                .expire_after(Expiration)
                .build()
        };
        Some(Self {
            summary: memory(16),
            detail: detail.then(|| memory(48)),
            disk,
            permits: Arc::new(Semaphore::new(8)),
        })
    }

    pub fn detail_enabled(&self) -> bool {
        self.detail.is_some()
    }

    pub async fn permit(&self) -> Result<SemaphorePermit<'_>> {
        tokio::time::timeout(Duration::from_millis(200), self.permits.acquire())
            .await
            .ok()
            .and_then(std::result::Result::ok)
            .ok_or_else(|| {
                metrics::counter!("linjian_post_cache_origin_rejected_total").increment(1);
                Error::Unavailable
            })
    }

    pub async fn read<Load: Future<Output = Result<Option<Entry>>>>(
        &self,
        key: Key,
        load: impl FnOnce() -> Load,
    ) -> Loaded {
        let memory = match key.projection {
            Projection::FirstPage => &self.summary,
            Projection::Detail(_) => self.detail.as_ref().expect("detail cache enabled"),
        };
        let kind = key.projection.label();
        if let Some(value) = memory.get(&key).await {
            metric(kind, "memory");
            return value;
        }
        memory
            .get_with(key.clone(), async {
                if let Some(disk) = &self.disk
                    && let Some((entry, size)) = disk.read(&key).await
                {
                    metric(kind, "disk");
                    return found(entry, size);
                }
                let permit = match self.permit().await {
                    Ok(permit) => permit,
                    Err(error) => return Loaded::Failed(error),
                };
                metric(kind, "origin");
                let result = tokio::time::timeout(Duration::from_secs(2), load()).await;
                drop(permit);
                match result {
                    Ok(Ok(Some(entry))) => {
                        let Ok(bytes) = serde_json::to_vec(&entry) else {
                            return Loaded::Failed(Error::Unavailable);
                        };
                        let size = bytes.len();
                        if let Some(disk) = &self.disk {
                            disk.enqueue(key, bytes, entry.expires);
                        }
                        found(entry, size)
                    }
                    Ok(Ok(None)) => Loaded::Missing,
                    Ok(Err(Error::Conflict)) => Loaded::Changed,
                    Ok(Err(error)) => Loaded::Failed(error),
                    Err(_) => Loaded::Failed(Error::Unavailable),
                }
            })
            .await
    }
}

fn found(entry: Entry, size: usize) -> Loaded {
    Loaded::Found {
        entry: Arc::new(entry),
        weight: size
            .saturating_mul(3)
            .saturating_add(512)
            .try_into()
            .unwrap_or(u32::MAX),
    }
}

fn metric(kind: &'static str, tier: &'static str) {
    metrics::counter!("linjian_post_cache_reads_total", "kind" => kind, "tier" => tier)
        .increment(1);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn post_read_cache_configuration_defaults_to_hybrid() {
        let root = Path::new("/data/media");
        let store_id = Uuid::new_v4();
        let settings = Settings::parse(root, store_id, |_| Ok(None)).unwrap();
        assert!(
            matches!(settings, Settings::Hybrid { detail: false, dir, namespace }
            if dir == root.join(".post-cache") && namespace == store_id.to_string())
        );

        for mode in ["off", "memory"] {
            let settings = Settings::parse(root, store_id, |key| {
                Ok(match key {
                    "LINJIAN_POST_CACHE_MODE" => Some(mode.into()),
                    "LINJIAN_POST_CACHE_DETAIL" => Some("true".into()),
                    _ => None,
                })
            })
            .unwrap();
            assert!(matches!(
                (mode, settings),
                ("off", Settings::Off) | ("memory", Settings::Memory { detail: true })
            ));
        }
    }

    #[tokio::test]
    async fn post_read_cache_coalesces_and_isolates_revisions() {
        let cache = Cache::new(Settings::Memory { detail: false }).unwrap();
        let key = Key {
            school: Uuid::new_v4(),
            version: Uuid::new_v4(),
            projection: Projection::FirstPage,
        };
        let calls = AtomicUsize::new(0);
        let load = || async {
            calls.fetch_add(1, Ordering::Relaxed);
            tokio::time::sleep(Duration::from_millis(10)).await;
            let created = Utc::now();
            Ok(Some(Entry {
                created,
                expires: created + Projection::FirstPage.ttl(),
                rows: vec![],
            }))
        };
        let (first, second, third) = tokio::join!(
            cache.read(key.clone(), load),
            cache.read(key.clone(), load),
            cache.read(key.clone(), load),
        );
        for value in [first, second, third] {
            assert!(matches!(value, Loaded::Found { .. }));
        }
        assert_eq!(calls.load(Ordering::Relaxed), 1);
        assert!(matches!(
            cache
                .read(
                    Key {
                        version: Uuid::new_v4(),
                        ..key
                    },
                    load
                )
                .await,
            Loaded::Found { .. }
        ));
        assert_eq!(calls.load(Ordering::Relaxed), 2);
    }
}
