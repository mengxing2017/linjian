use crate::business::{Error, Result};
use crate::media::config::Config;
use rustix::fs::{AtFlags, Mode, OFlags};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{Read, Write},
    sync::{Arc, Mutex},
};
use tokio::sync::Semaphore;
use uuid::Uuid;

type ThumbnailCache = Arc<Mutex<std::collections::VecDeque<(String, Vec<u8>)>>>;
type ThumbnailFlights =
    Arc<Mutex<std::collections::HashMap<String, std::sync::Weak<tokio::sync::Mutex<()>>>>>;
type SiteLogoCache = Arc<tokio::sync::Mutex<std::collections::VecDeque<(String, Vec<u8>)>>>;

#[derive(Clone, Debug)]
pub struct Files {
    root: Arc<File>,
    pub store_id: Uuid,
    pub config: Arc<Config>,
    decode: Arc<Semaphore>,
    thumbnails: ThumbnailCache,
    thumbnail_flights: ThumbnailFlights,
    pub(crate) site_logos: SiteLogoCache,
}
fn io(_: impl std::fmt::Display) -> Error {
    Error::Unavailable
}
pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
impl Files {
    pub async fn validate_qr(&self, bytes: Vec<u8>) -> Result<()> {
        let permit = self
            .decode
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::RateLimited)?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            crate::media::domain::qr::validate(&bytes)
        })
        .await
        .map_err(io)?
    }
    pub async fn site_logo(&self, bytes: Vec<u8>) -> Result<Vec<crate::site::logo::LogoImage>> {
        let permit = self
            .decode
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::RateLimited)?;
        let limits = self.config.upload.clone();
        let task = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            crate::business::require(bytes.len() <= limits.max_image_bytes, "图片超过大小限制")?;
            let images = crate::site::logo::generate(&bytes)?;
            let (width, height) = image::ImageReader::new(std::io::Cursor::new(&bytes))
                .with_guessed_format()
                .map_err(io)?
                .into_dimensions()
                .map_err(io)?;
            crate::business::require(
                width <= limits.max_width
                    && height <= limits.max_height
                    && u64::from(width) * u64::from(height) <= limits.max_pixels,
                "图片尺寸超过限制",
            )?;
            Ok(images)
        });
        tokio::time::timeout(std::time::Duration::from_secs(15), task)
            .await
            .map_err(io)?
            .map_err(io)?
    }
    pub fn open(config: Config) -> Result<Self> {
        Self::open_for_startup(config).map_err(|error| Error::Configuration(error.to_string()))
    }
    pub(crate) fn open_for_startup(config: Config) -> std::io::Result<Self> {
        let context = |operation: &'static str| {
            let path = config.storage.filesystem_root.clone();
            move |error: &dyn std::fmt::Display| {
                std::io::Error::other(format!(
                    "media storage at {}: {operation}: {error}",
                    path.display()
                ))
            }
        };
        config
            .validate()
            .map_err(|error| context("validate configuration")(&error))?;
        std::fs::create_dir_all(&config.storage.filesystem_root)
            .map_err(|error| context("create directory")(&error))?;
        let root = File::from(
            rustix::fs::open(
                &config.storage.filesystem_root,
                OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC,
                Mode::empty(),
            )
            .map_err(|error| context("open directory")(&error))?,
        );
        let marker = ".linjian-store";
        match rustix::fs::openat(
            &root,
            marker,
            OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::NOFOLLOW,
            Mode::RUSR | Mode::WUSR,
        ) {
            Ok(fd) => {
                let mut f = File::from(fd);
                f.write_all(Uuid::new_v4().to_string().as_bytes())
                    .map_err(|error| context("write .linjian-store")(&error))?;
                f.sync_all()
                    .map_err(|error| context("sync .linjian-store")(&error))?;
                root.sync_all()
                    .map_err(|error| context("sync directory")(&error))?;
            }
            Err(rustix::io::Errno::EXIST) => {}
            Err(error) => return Err(context("create .linjian-store")(&error)),
        }
        let mut value = String::new();
        File::from(
            rustix::fs::openat(
                &root,
                marker,
                OFlags::RDONLY | OFlags::NOFOLLOW,
                Mode::empty(),
            )
            .map_err(|error| context("open .linjian-store")(&error))?,
        )
        .take(64)
        .read_to_string(&mut value)
        .map_err(|error| context("read .linjian-store")(&error))?;
        let store_id = value
            .parse::<Uuid>()
            .map_err(|error| context("parse .linjian-store UUID")(&error))?;
        Ok(Self {
            root: Arc::new(root),
            store_id,
            decode: Arc::new(Semaphore::new(config.upload.decode_concurrency)),
            thumbnails: Arc::new(Mutex::new(std::collections::VecDeque::new())),
            thumbnail_flights: Arc::new(Mutex::new(std::collections::HashMap::new())),
            site_logos: Arc::new(tokio::sync::Mutex::new(std::collections::VecDeque::new())),
            config: Arc::new(config),
        })
    }
    pub async fn feed_thumbnail(&self, bytes: Vec<u8>) -> Result<Vec<u8>> {
        self.thumbnail_with(digest(&bytes), async { Ok(bytes) })
            .await
    }
    pub async fn feed_thumbnail_asset(
        &self,
        store: Uuid,
        id: Uuid,
        size: i64,
        hash: String,
    ) -> Result<Vec<u8>> {
        if store != self.store_id || !(1..=5 * 1024 * 1024).contains(&size) {
            return Err(Error::Unavailable);
        }
        let key = format!("feed-v1:{store}:{id}:{size}:{hash}");
        self.thumbnail_with(key, self.read(store, id, size, hash))
            .await
    }
    fn cached_thumbnail(&self, key: &str) -> Result<Option<Vec<u8>>> {
        let mut entries = self.thumbnails.lock().map_err(io)?;
        let Some(index) = entries.iter().position(|(hash, _)| hash == key) else {
            return Ok(None);
        };
        let entry = entries.remove(index).ok_or(Error::Unavailable)?;
        let output = entry.1.clone();
        entries.push_back(entry);
        Ok(Some(output))
    }
    async fn thumbnail_with(
        &self,
        key: String,
        load: impl std::future::Future<Output = Result<Vec<u8>>>,
    ) -> Result<Vec<u8>> {
        let started = std::time::Instant::now();
        if let Some(output) = self.cached_thumbnail(&key)? {
            tracing::debug!(
                cache_hit = true,
                elapsed_ms = started.elapsed().as_millis() as u64,
                "feed thumbnail"
            );
            return Ok(output);
        }
        let flight = {
            let mut flights = self.thumbnail_flights.lock().map_err(io)?;
            flights.retain(|_, flight| flight.strong_count() > 0);
            if let Some(flight) = flights.get(&key).and_then(std::sync::Weak::upgrade) {
                flight
            } else {
                let flight = Arc::new(tokio::sync::Mutex::new(()));
                flights.insert(key.clone(), Arc::downgrade(&flight));
                flight
            }
        };
        let _flight = flight.lock().await;
        if let Some(output) = self.cached_thumbnail(&key)? {
            tracing::debug!(
                cache_hit = true,
                elapsed_ms = started.elapsed().as_millis() as u64,
                "feed thumbnail"
            );
            return Ok(output);
        }
        let permit = self
            .decode
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::RateLimited)?;
        let bytes = load.await?;
        let output = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            crate::media::domain::feed_thumbnail(&bytes)
        })
        .await
        .map_err(io)??;
        tracing::debug!(
            cache_hit = false,
            elapsed_ms = started.elapsed().as_millis() as u64,
            size_bytes = output.len(),
            "feed thumbnail"
        );
        let mut entries = self.thumbnails.lock().map_err(io)?;
        entries.push_back((key, output.clone()));
        while entries.len() > 64
            || entries.iter().map(|(_, bytes)| bytes.len()).sum::<usize>() > 4 * 1024 * 1024
        {
            entries.pop_front();
        }
        Ok(output)
    }
    pub async fn validate(&self, bytes: Vec<u8>) -> Result<(String, u32, u32, Vec<u8>)> {
        let permit = self
            .decode
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::RateLimited)?;
        let limits = self.config.upload.clone();
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            crate::business::require(bytes.len() <= limits.max_image_bytes, "图片超过大小限制")?;
            let (mime, w, h) = crate::media::domain::validate(&bytes)?;
            crate::business::require(
                w <= limits.max_width
                    && h <= limits.max_height
                    && u64::from(w) * u64::from(h) <= limits.max_pixels,
                "图片尺寸超过限制",
            )?;
            Ok((mime, w, h, bytes))
        })
        .await
        .map_err(io)?
    }
    pub async fn prepare_image(
        &self,
        bytes: Vec<u8>,
        purpose: &str,
    ) -> Result<(String, u32, u32, Vec<u8>)> {
        self.prepare_image_matching(Arc::new(bytes), purpose, None)
            .await
    }
    pub(super) async fn prepare_image_matching(
        &self,
        bytes: Arc<Vec<u8>>,
        purpose: &str,
        expected_hash: Option<String>,
    ) -> Result<(String, u32, u32, Vec<u8>)> {
        let purpose = purpose.to_owned();
        let permit = tokio::time::timeout(
            std::time::Duration::from_secs(15),
            self.decode.clone().acquire_owned(),
        )
        .await
        .map_err(|_| Error::RateLimited)?
        .map_err(|_| Error::Unavailable)?;
        let limits = self.config.upload.clone();
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let started = std::time::Instant::now();
            let input_bytes = bytes.len();
            crate::business::require(bytes.len() <= limits.max_image_bytes, "图片超过大小限制")?;
            let mut output = crate::media::domain::static_image::prepare(
                &bytes,
                limits.max_width,
                limits.max_height,
                limits.max_pixels,
            )?;
            if let Some(expected) = expected_hash
                && digest(&output.bytes) != expected
            {
                output = crate::media::domain::static_image::prepare_legacy(
                    &bytes,
                    limits.max_width,
                    limits.max_height,
                    limits.max_pixels,
                )?;
                if digest(&output.bytes) != expected {
                    return Err(Error::Conflict);
                }
            }
            tracing::info!(
                input_bytes,
                output_bytes = output.bytes.len(),
                output_width = output.width,
                output_height = output.height,
                elapsed_ms = started.elapsed().as_millis() as u64,
                purpose,
                "image processed"
            );
            Ok((output.mime_type, output.width, output.height, output.bytes))
        })
        .await
        .map_err(io)?
    }
    pub async fn write(&self, id: Uuid, bytes: Vec<u8>) -> Result<()> {
        self.write_guarded(id, bytes, ()).await
    }
    pub(crate) async fn write_guarded<Guard: Send + 'static>(
        &self,
        id: Uuid,
        bytes: Vec<u8>,
        guard: Guard,
    ) -> Result<Guard> {
        let root = self.root.clone();
        let permit = crate::resources::file_io().enter_wait().await?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let temp = format!("{id}.tmp");
            let key = format!("{id}.blob");
            let fd = rustix::fs::openat(
                &*root,
                &temp,
                OFlags::CREATE | OFlags::EXCL | OFlags::WRONLY | OFlags::NOFOLLOW,
                Mode::RUSR | Mode::WUSR,
            )
            .map_err(io)?;
            let mut file = File::from(fd);
            file.write_all(&bytes).map_err(io)?;
            file.sync_all().map_err(io)?;
            rustix::fs::renameat(&*root, &temp, &*root, &key).map_err(io)?;
            root.sync_all().map_err(io)?;
            Ok(guard)
        })
        .await
        .map_err(io)?
    }
    pub(super) async fn resume_write(&self, id: Uuid, bytes: Vec<u8>) -> Result<()> {
        let root = self.root.clone();
        let permit = crate::resources::file_io().enter_wait().await?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            match rustix::fs::unlinkat(&*root, format!("{id}.tmp"), AtFlags::empty()) {
                Ok(()) | Err(rustix::io::Errno::NOENT) => Ok(()),
                Err(error) => Err(io(error)),
            }
        })
        .await
        .map_err(io)??;
        self.write(id, bytes).await
    }
    pub async fn read(&self, store: Uuid, id: Uuid, size: i64, hash: String) -> Result<Vec<u8>> {
        if store != self.store_id || !(1..=5 * 1024 * 1024).contains(&size) {
            return Err(Error::Unavailable);
        }
        let root = self.root.clone();
        let permit = crate::resources::file_io().enter_wait().await?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            let fd = rustix::fs::openat(
                &*root,
                format!("{id}.blob"),
                OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK,
                Mode::empty(),
            )
            .map_err(io)?;
            let f = File::from(fd);
            if !f.metadata().map_err(io)?.is_file() {
                return Err(Error::Unavailable);
            }
            let mut bytes = Vec::new();
            f.take(size as u64 + 1)
                .read_to_end(&mut bytes)
                .map_err(io)?;
            if bytes.len() as i64 != size || digest(&bytes) != hash {
                return Err(Error::Unavailable);
            }
            Ok(bytes)
        })
        .await
        .map_err(io)?
    }
    pub async fn delete(&self, store: Uuid, id: Uuid) -> Result<()> {
        if store != self.store_id {
            return Err(Error::Unavailable);
        }
        let root = self.root.clone();
        let permit = crate::resources::file_io().enter()?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            for suffix in ["tmp", "blob"] {
                match rustix::fs::unlinkat(&*root, format!("{id}.{suffix}"), AtFlags::empty()) {
                    Ok(()) | Err(rustix::io::Errno::NOENT) => {}
                    Err(e) => return Err(io(e)),
                }
            }
            root.sync_all().map_err(io)?;
            Ok(())
        })
        .await
        .map_err(io)?
    }
}
impl Default for Files {
    fn default() -> Self {
        static TEST_FILES: std::sync::OnceLock<Files> = std::sync::OnceLock::new();
        TEST_FILES
            .get_or_init(|| {
                // Explicitly used by test application builders. Production loads a
                // required TOML file; it never falls back to this temporary directory.
                Self::open(Config::local(
                    std::env::temp_dir().join(format!("linjian-test-media-{}", std::process::id())),
                ))
                .expect("test media directory")
            })
            .clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn startup_errors_identify_directory_operation_and_cause() {
        let root = std::env::temp_dir().join(format!("linjian-startup-test-{}", Uuid::new_v4()));
        std::fs::write(&root, b"not a directory").unwrap();
        let error = Files::open_for_startup(Config::local(root.clone())).unwrap_err();
        let message = error.to_string();
        assert!(message.contains(&root.display().to_string()));
        assert!(message.contains("create directory"));
        assert!(message.contains("exists") || message.contains("directory"));
        std::fs::remove_file(&root).unwrap();

        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join(".linjian-store"), b"invalid-marker").unwrap();
        let error = Files::open_for_startup(Config::local(root.clone())).unwrap_err();
        assert!(error.to_string().contains("parse .linjian-store UUID"));
        assert_eq!(
            std::fs::read(root.join(".linjian-store")).unwrap(),
            b"invalid-marker"
        );
        assert!(matches!(
            Files::open(Config::local(root.clone())),
            Err(Error::Configuration(message)) if message.contains("parse .linjian-store UUID")
        ));
        std::fs::remove_dir_all(root).unwrap();
    }
    fn fixture() -> (Files, std::path::PathBuf) {
        let root = std::env::temp_dir().join(format!("linjian-files-test-{}", Uuid::new_v4()));
        (Files::open(Config::local(root.clone())).unwrap(), root)
    }
    #[tokio::test]
    async fn image_preparation_is_bounded_and_other_purposes_keep_their_bytes() {
        let (files, root) = fixture();
        let mut buffer = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(8, 6)
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        let input = buffer.into_inner();
        for purpose in ["post_image", "feedback_evidence"] {
            let (mime, width, height, output) =
                files.prepare_image(input.clone(), purpose).await.unwrap();
            assert_eq!((mime.as_str(), width, height), ("image/jpeg", 8, 6));
            assert!(output.len() <= crate::media::domain::static_image::MAX_STORED_BYTES);
            assert_ne!(output, input);
        }
        let (_, _, _, unmodified) = files.validate(input.clone()).await.unwrap();
        assert_eq!(unmodified, input);
        let _permits = files
            .decode
            .clone()
            .acquire_many_owned(files.config.upload.decode_concurrency as u32)
            .await
            .unwrap();
        assert!(
            tokio::time::timeout(
                std::time::Duration::from_millis(20),
                files.prepare_image(input.clone(), "feedback_evidence")
            )
            .await
            .is_err()
        );
        drop(_permits);
        assert!(
            files
                .prepare_image(input, "feedback_evidence")
                .await
                .is_ok()
        );
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn image_preparation_preserves_pending_legacy_hashes() {
        let (files, root) = fixture();
        let mut buffer = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(8, 6)
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        let input = Arc::new(buffer.into_inner());
        let legacy =
            crate::media::domain::static_image::prepare_legacy(&input, 8192, 8192, 24_000_000)
                .unwrap();
        let current = files
            .prepare_image_matching(input.clone(), "post_image", None)
            .await
            .unwrap();
        assert_ne!(current.3, legacy.bytes);
        for expected in [&legacy.bytes, &current.3] {
            let prepared = files
                .prepare_image_matching(input.clone(), "post_image", Some(digest(expected)))
                .await
                .unwrap();
            assert_eq!(&prepared.3, expected);
        }
        assert!(matches!(
            files
                .prepare_image_matching(input, "post_image", Some(digest(b"wrong")))
                .await,
            Err(Error::Conflict)
        ));
        std::fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn thumbnails_are_reused_without_mutating_original_assets() {
        let (files, root) = fixture();
        let mut buffer = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(640, 480)
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        let bytes = buffer.into_inner();
        let first = files.feed_thumbnail(bytes.clone()).await.unwrap();
        let second = files.feed_thumbnail(bytes).await.unwrap();
        assert_eq!(first, second);
        assert_eq!(files.thumbnails.lock().unwrap().len(), 1);
        assert!(files.feed_thumbnail(b"invalid".to_vec()).await.is_err());
        assert_eq!(files.thumbnails.lock().unwrap().len(), 1);
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn thumbnail_hits_skip_original_reads_and_decode_permits() {
        let (files, root) = fixture();
        let mut buffer = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(64, 64)
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        let bytes = buffer.into_inner();
        let id = Uuid::new_v4();
        let hash = digest(&bytes);
        let size = bytes.len() as i64;
        files.write(id, bytes).await.unwrap();
        let first = files
            .feed_thumbnail_asset(files.store_id, id, size, hash.clone())
            .await
            .unwrap();
        files.delete(files.store_id, id).await.unwrap();
        let _permits = files
            .decode
            .acquire_many(files.decode.available_permits() as u32)
            .await
            .unwrap();
        let cached = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            files.feed_thumbnail_asset(files.store_id, id, size, hash.clone()),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(cached, first);
        assert!(
            files
                .feed_thumbnail_asset(Uuid::new_v4(), id, size, hash)
                .await
                .is_err()
        );
        std::fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn same_thumbnail_is_loaded_once_and_different_keys_do_not_hold_the_cache_lock() {
        let (files, root) = fixture();
        let mut buffer = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(64, 64)
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        let bytes = buffer.into_inner();
        let loads = std::sync::atomic::AtomicUsize::new(0);
        let load = || async {
            loads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            tokio::task::yield_now().await;
            Ok(bytes.clone())
        };
        let (first, second) = tokio::join!(
            files.thumbnail_with("same".into(), load()),
            files.thumbnail_with("same".into(), load())
        );
        assert_eq!(first.unwrap(), second.unwrap());
        assert_eq!(loads.load(std::sync::atomic::Ordering::SeqCst), 1);
        let barrier = tokio::sync::Barrier::new(2);
        let load = || async {
            barrier.wait().await;
            Ok(bytes.clone())
        };
        let results = tokio::time::timeout(std::time::Duration::from_secs(2), async {
            tokio::join!(
                files.thumbnail_with("different-a".into(), load()),
                files.thumbnail_with("different-b".into(), load())
            )
        })
        .await
        .unwrap();
        results.0.unwrap();
        results.1.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn persistence_integrity_and_idempotent_deletion() {
        let (files, root) = fixture();
        let id = Uuid::new_v4();
        let bytes = b"private image".to_vec();
        files.write(id, bytes.clone()).await.unwrap();
        let reopened = Files::open(Config::local(root.clone())).unwrap();
        assert_eq!(files.store_id, reopened.store_id);
        assert_eq!(
            reopened
                .read(files.store_id, id, bytes.len() as i64, digest(&bytes))
                .await
                .unwrap(),
            bytes
        );
        assert!(
            files
                .read(Uuid::new_v4(), id, bytes.len() as i64, digest(&bytes))
                .await
                .is_err()
        );
        assert!(
            files
                .read(files.store_id, id, bytes.len() as i64, digest(b"other"))
                .await
                .is_err()
        );
        files.delete(files.store_id, id).await.unwrap();
        files.delete(files.store_id, id).await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn refuses_symlink_reads_and_symlink_root() {
        let (files, root) = fixture();
        let id = Uuid::new_v4();
        let outside = root.with_extension("private");
        std::fs::write(&outside, b"secret").unwrap();
        std::os::unix::fs::symlink(&outside, root.join(format!("{id}.blob"))).unwrap();
        assert!(
            files
                .read(files.store_id, id, 6, digest(b"secret"))
                .await
                .is_err()
        );
        let alias = root.with_extension("alias");
        std::os::unix::fs::symlink(&root, &alias).unwrap();
        assert!(Files::open(Config::local(alias.clone())).is_err());
        std::fs::remove_file(alias).unwrap();
        std::fs::remove_file(outside).unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
}
