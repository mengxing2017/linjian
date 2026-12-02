use crate::{
    business::{Error, Result},
    identity::south::port::PasswordEngine,
};
use std::sync::Arc;
use tokio::sync::Semaphore;

#[derive(Clone)]
pub(super) struct Work<Passwords> {
    engine: Passwords,
    permits: Arc<Semaphore>,
}

impl<Passwords: PasswordEngine> Work<Passwords> {
    pub(super) fn new(engine: Passwords) -> Self {
        let concurrency = std::thread::available_parallelism()
            .map(usize::from)
            .unwrap_or(1)
            .clamp(1, 4);
        Self {
            engine,
            permits: Arc::new(Semaphore::new(concurrency)),
        }
    }

    async fn run<Output: Send + 'static>(
        &self,
        operation: &'static str,
        work: impl FnOnce(Passwords) -> Result<Output> + Send + 'static,
    ) -> Result<Output> {
        let permit = self.permits.clone().try_acquire_owned().map_err(|_| {
            tracing::warn!(operation, "password work capacity exhausted");
            Error::CaptchaRateLimited(1)
        })?;
        let engine = self.engine.clone();
        let started = std::time::Instant::now();
        let result = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            work(engine)
        })
        .await
        .map_err(|_| Error::Unavailable)
        .and_then(std::convert::identity);
        if matches!(result, Err(Error::Unavailable)) {
            tracing::error!(
                operation,
                elapsed_ms = started.elapsed().as_millis() as u64,
                "password work failed; inspect hash encoding and blocking worker health"
            );
        }
        result
    }

    pub(super) async fn hash(&self, password: &str) -> Result<String> {
        let password = password.to_owned();
        self.run("hash", move |engine| engine.hash(&password)).await
    }

    pub(super) async fn verify(&self, password: &str, hash: &str) -> Result<bool> {
        let password = password.to_owned();
        let hash = hash.to_owned();
        self.run("verify", move |engine| engine.verify(&password, &hash))
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Mutex, mpsc};
    use std::time::Duration;

    #[tokio::test]
    async fn preserves_password_engine_results_and_verification_errors() {
        let work = Work::new(ThreadCheckedPasswords(std::thread::current().id()));
        let hash = work.hash("password-at-least-12").await.unwrap();
        assert_eq!(hash, "password-at-least-12");
        assert!(work.verify("password-at-least-12", &hash).await.unwrap());
        assert!(!work.verify("wrong-password", &hash).await.unwrap());
        assert!(matches!(
            work.verify("password", "invalid-hash").await,
            Err(Error::Unavailable)
        ));
    }

    #[derive(Clone)]
    struct ThreadCheckedPasswords(std::thread::ThreadId);

    impl PasswordEngine for ThreadCheckedPasswords {
        fn hash(&self, password: &str) -> Result<String> {
            assert_ne!(self.0, std::thread::current().id());
            Ok(password.to_owned())
        }

        fn verify(&self, password: &str, hash: &str) -> Result<bool> {
            assert_ne!(self.0, std::thread::current().id());
            if hash == "invalid-hash" {
                return Err(Error::Unavailable);
            }
            Ok(password == hash)
        }
    }

    #[tokio::test]
    async fn hashing_and_verification_never_run_on_the_async_worker() {
        let work = Work::new(ThreadCheckedPasswords(std::thread::current().id()));
        let hash = work.hash("password").await.unwrap();
        assert!(work.verify("password", &hash).await.unwrap());
    }

    #[tokio::test]
    async fn worker_failure_releases_capacity_and_returns_service_error() {
        let work = Work::new(ThreadCheckedPasswords(std::thread::current().id()));
        let capacity = work.permits.available_permits();
        let result: Result<()> = work.run("verify", |_| panic!("worker failed")).await;
        assert!(matches!(result, Err(Error::Unavailable)));
        assert_eq!(work.permits.available_permits(), capacity);
        assert_eq!(work.hash("password").await.unwrap(), "password");
    }

    #[derive(Clone)]
    struct BlockingPasswords {
        started: Arc<Mutex<Option<tokio::sync::oneshot::Sender<()>>>>,
        finish: Arc<Mutex<mpsc::Receiver<()>>>,
    }

    impl PasswordEngine for BlockingPasswords {
        fn hash(&self, password: &str) -> Result<String> {
            self.started
                .lock()
                .unwrap()
                .take()
                .unwrap()
                .send(())
                .unwrap();
            self.finish
                .lock()
                .unwrap()
                .recv_timeout(Duration::from_secs(10))
                .unwrap();
            Ok(password.to_owned())
        }

        fn verify(&self, _: &str, _: &str) -> Result<bool> {
            panic!("saturated work must not reach the password engine")
        }
    }

    #[tokio::test]
    async fn clones_share_capacity_and_cancellation_keeps_running_work_bounded() {
        let (started, ready) = tokio::sync::oneshot::channel();
        let (finish, receiver) = mpsc::channel();
        let work = Work {
            engine: BlockingPasswords {
                started: Arc::new(Mutex::new(Some(started))),
                finish: Arc::new(Mutex::new(receiver)),
            },
            permits: Arc::new(Semaphore::new(1)),
        };
        let clone = work.clone();
        let task = tokio::spawn(async move { clone.hash("password").await });
        tokio::time::timeout(Duration::from_secs(5), ready)
            .await
            .unwrap()
            .unwrap();
        task.abort();
        assert!(task.await.unwrap_err().is_cancelled());
        assert!(matches!(
            work.hash("password").await,
            Err(Error::CaptchaRateLimited(1))
        ));
        assert!(matches!(
            work.verify("password", "hash").await,
            Err(Error::CaptchaRateLimited(1))
        ));
        finish.send(()).unwrap();
        let permit = tokio::time::timeout(Duration::from_secs(5), work.permits.acquire())
            .await
            .unwrap()
            .unwrap();
        drop(permit);
        assert_eq!(work.permits.available_permits(), 1);
    }
}
