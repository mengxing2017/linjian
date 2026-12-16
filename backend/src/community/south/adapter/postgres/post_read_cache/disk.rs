use super::{Entry, Key};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::OpenOptions,
    io,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{fs, io::AsyncReadExt, sync::mpsc};

const FORMAT: u8 = 1;
const CAPACITY: u64 = 1024 * 1024 * 1024;
const MAX_FILE: u64 = 512 * 1024;
const MAX_FILES: usize = 8192;

#[derive(Clone)]
pub(super) struct Disk {
    root: Arc<PathBuf>,
    namespace: Arc<str>,
    writer: mpsc::Sender<Write>,
}

#[derive(Serialize, Deserialize)]
struct FileEntry {
    format: u8,
    namespace: String,
    key: Key,
    checksum: String,
    payload: String,
}

struct Write {
    path: PathBuf,
    bytes: Vec<u8>,
    expires: DateTime<Utc>,
}

struct Stored {
    size: u64,
    created: DateTime<Utc>,
    expires: DateTime<Utc>,
}

impl Disk {
    pub fn open(root: &Path, namespace: String) -> io::Result<Self> {
        let root = root.join("post-read-v1");
        let mut directory = std::fs::DirBuilder::new();
        directory.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            directory.mode(0o700);
        }
        directory.create(&root)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let metadata = std::fs::symlink_metadata(&root)?;
            if !metadata.is_dir() || metadata.permissions().mode() & 0o077 != 0 {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "post cache directory must be private",
                ));
            }
        }
        let lock = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(root.join(".lock"))?;
        lock.try_lock()?;
        let root = Arc::new(root);
        let (writer, mut receiver) = mpsc::channel::<Write>(32);
        let worker_root = root.clone();
        tokio::spawn(async move {
            let _lock = lock;
            let mut files = HashMap::new();
            if scan(&worker_root, &mut files).await.is_err() {
                disk_error("scan");
                return;
            }
            let mut cleanup = tokio::time::interval(Duration::from_secs(30));
            loop {
                tokio::select! {
                    _ = cleanup.tick() => {
                        if prune(&mut files, 0).await.is_err() { disk_error("prune"); }
                    }
                    request = receiver.recv() => {
                        let Some(request) = request else { break };
                        if write(&mut files, request).await.is_err() { disk_error("write"); }
                    }
                }
            }
        });
        Ok(Self {
            root,
            namespace: namespace.into(),
            writer,
        })
    }

    fn path(&self, key: &Key) -> PathBuf {
        let bytes =
            serde_json::to_vec(&(&self.namespace.as_ref(), key)).expect("cache key serializes");
        self.root.join(format!("{}.json", digest(&bytes)))
    }

    pub async fn read(&self, key: &Key) -> Option<(Entry, usize)> {
        let loaded = read_file(&self.path(key)).await;
        let (file, entry, _) = match loaded {
            Ok(value) => value,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return None,
            Err(_) => {
                disk_error("read");
                return None;
            }
        };
        let now = Utc::now();
        if file.key != *key
            || file.namespace != self.namespace.as_ref()
            || entry.created > now
            || entry.expires <= now
            || entry.expires > entry.created + key.projection.ttl()
        {
            return None;
        }
        Some((entry, file.payload.len()))
    }

    pub fn enqueue(&self, key: Key, bytes: Vec<u8>, expires: DateTime<Utc>) {
        if bytes.len() as u64 > MAX_FILE {
            return;
        }
        let path = self.path(&key);
        let checksum = digest(&bytes);
        let Ok(payload) = String::from_utf8(bytes) else {
            return;
        };
        let file = FileEntry {
            format: FORMAT,
            namespace: self.namespace.to_string(),
            key,
            checksum,
            payload,
        };
        if let Ok(bytes) = serde_json::to_vec(&file)
            && bytes.len() as u64 <= MAX_FILE
            && self
                .writer
                .try_send(Write {
                    path,
                    bytes,
                    expires,
                })
                .is_err()
        {
            disk_error("enqueue");
        }
    }
}

async fn read_file(path: &Path) -> io::Result<(FileEntry, Entry, u64)> {
    let metadata = fs::symlink_metadata(path).await?;
    if !metadata.is_file() || metadata.len() > MAX_FILE {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    let size = fs::File::open(path)
        .await?
        .take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .await? as u64;
    if size > MAX_FILE {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let file: FileEntry = serde_json::from_slice(&bytes)?;
    if file.format != FORMAT || file.checksum != digest(file.payload.as_bytes()) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let entry = serde_json::from_str(&file.payload)?;
    Ok((file, entry, size))
}

async fn scan(root: &Path, files: &mut HashMap<PathBuf, Stored>) -> io::Result<()> {
    let mut directory = fs::read_dir(root).await?;
    while let Some(item) = directory.next_entry().await? {
        let path = item.path();
        match path.extension().and_then(|extension| extension.to_str()) {
            Some("json") => match read_file(&path).await {
                Ok((_, entry, size)) if entry.expires > Utc::now() => {
                    files.insert(
                        path,
                        Stored {
                            size,
                            created: entry.created,
                            expires: entry.expires,
                        },
                    );
                }
                _ => fs::remove_file(path).await?,
            },
            Some("tmp") => fs::remove_file(path).await?,
            _ => (),
        }
    }
    prune(files, 0).await
}

async fn prune(files: &mut HashMap<PathBuf, Stored>, required: u64) -> io::Result<()> {
    let now = Utc::now();
    let mut candidates: Vec<_> = files
        .iter()
        .map(|(path, file)| (file.expires > now, file.created, path.clone()))
        .collect();
    candidates.sort_unstable();
    let mut occupied: u64 = files.values().map(|file| file.size).sum();
    for (valid, _, path) in candidates {
        if valid
            && occupied + required <= CAPACITY
            && files.len() + usize::from(required > 0) <= MAX_FILES
        {
            break;
        }
        match fs::remove_file(&path).await {
            Ok(()) => (),
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
        if let Some(file) = files.remove(&path) {
            occupied -= file.size;
        }
    }
    metrics::gauge!("linjian_post_cache_disk_bytes").set(occupied as f64);
    Ok(())
}

async fn write(files: &mut HashMap<PathBuf, Stored>, request: Write) -> io::Result<()> {
    let created = Utc::now();
    if request.expires <= created {
        return Ok(());
    }
    let size = request.bytes.len() as u64;
    prune(files, size).await?;
    let temporary = request.path.with_extension("tmp");
    if let Err(error) = async {
        fs::write(&temporary, request.bytes).await?;
        fs::rename(&temporary, &request.path).await
    }
    .await
    {
        if let Err(cleanup) = fs::remove_file(temporary).await
            && cleanup.kind() != io::ErrorKind::NotFound
        {
            return Err(cleanup);
        }
        return Err(error);
    }
    files.insert(
        request.path,
        Stored {
            size,
            created,
            expires: request.expires,
        },
    );
    metrics::gauge!("linjian_post_cache_disk_bytes")
        .set(files.values().map(|file| file.size).sum::<u64>() as f64);
    Ok(())
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn disk_error(operation: &'static str) {
    metrics::counter!("linjian_post_cache_disk_errors_total", "operation" => operation)
        .increment(1);
}

#[cfg(test)]
mod tests {
    use super::super::Projection;
    use super::*;
    use uuid::Uuid;

    #[tokio::test]
    async fn post_read_cache_disk_reopens_and_ignores_corrupt_payload() {
        let directory = std::env::temp_dir().join(format!("linjian-post-cache-{}", Uuid::new_v4()));
        let namespace = "test".to_string();
        let key = Key {
            school: Uuid::new_v4(),
            version: Uuid::new_v4(),
            projection: Projection::FirstPage,
        };
        let created = Utc::now();
        let entry = Entry {
            created,
            expires: created + key.projection.ttl(),
            rows: Vec::new(),
        };
        let disk = Disk::open(&directory, namespace.clone()).unwrap();
        disk.enqueue(
            key.clone(),
            serde_json::to_vec(&entry).unwrap(),
            entry.expires,
        );
        tokio::time::timeout(Duration::from_secs(3), async {
            while disk.read(&key).await.is_none() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        drop(disk);
        let reopened = tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                if let Ok(disk) = Disk::open(&directory, namespace.clone()) {
                    break disk;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(reopened.read(&key).await.unwrap().0.expires, entry.expires);
        fs::write(reopened.path(&key), b"broken").await.unwrap();
        assert!(reopened.read(&key).await.is_none());
        drop(reopened);
        fs::remove_dir_all(directory).await.unwrap();
    }
}
