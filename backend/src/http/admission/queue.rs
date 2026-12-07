use crate::business::Error;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, TryAcquireError},
    time::{Duration, Instant},
};

#[derive(Clone)]
pub(super) struct Queue(Arc<Inner>);

struct Inner {
    class: &'static str,
    active: Arc<Semaphore>,
    resident: Arc<Semaphore>,
    active_limit: usize,
    resident_limit: usize,
    waiting: AtomicUsize,
    wait: Duration,
}

#[derive(Debug)]
pub(super) struct Rejection {
    pub error: Error,
    pub reason: &'static str,
}

fn expired(deadline: Instant) -> Rejection {
    let request_expired = Instant::now() >= deadline;
    Rejection {
        error: if request_expired {
            Error::Unavailable
        } else {
            Error::RateLimited
        },
        reason: if request_expired {
            "request_timeout"
        } else {
            "queue_timeout"
        },
    }
}

pub(super) struct Permit {
    active: Option<OwnedSemaphorePermit>,
    resident: Resident,
}

struct Resident {
    permit: Option<OwnedSemaphorePermit>,
    inner: Arc<Inner>,
}

struct Waiting(Arc<Inner>);

impl Inner {
    fn record(&self, event: &'static str) {
        tracing::debug!(
            class = self.class,
            event,
            active = self.active_limit - self.active.available_permits(),
            resident = self.resident_limit - self.resident.available_permits(),
            waiting = self.waiting.load(Ordering::Relaxed),
            "http admission occupancy"
        );
    }
}

impl Queue {
    #[cfg(test)]
    pub(super) fn counts(&self) -> (usize, usize, usize) {
        (
            self.0.active_limit - self.0.active.available_permits(),
            self.0.resident_limit - self.0.resident.available_permits(),
            self.0.waiting.load(Ordering::Relaxed),
        )
    }

    #[cfg(test)]
    pub(super) fn close(&self) {
        self.0.active.close();
    }

    pub(super) fn new(class: &'static str, active: usize, extra: usize, wait: Duration) -> Self {
        assert!(active > 0);
        Self(Arc::new(Inner {
            class,
            active: Arc::new(Semaphore::new(active)),
            resident: Arc::new(Semaphore::new(active + extra)),
            active_limit: active,
            resident_limit: active + extra,
            waiting: AtomicUsize::new(0),
            wait: if extra == 0 { Duration::ZERO } else { wait },
        }))
    }

    pub(super) async fn enter(&self, deadline: Instant) -> Result<Permit, Rejection> {
        let permit = self
            .0
            .resident
            .clone()
            .try_acquire_owned()
            .map_err(|error| {
                let (error, reason) = match error {
                    TryAcquireError::NoPermits => (Error::RateLimited, "resident_full"),
                    TryAcquireError::Closed => (Error::Unavailable, "queue_closed"),
                };
                Rejection { error, reason }
            })?;
        let resident = Resident {
            permit: Some(permit),
            inner: self.0.clone(),
        };
        self.0.waiting.fetch_add(1, Ordering::Relaxed);
        let waiting = Waiting(self.0.clone());
        self.0.record("waiting");
        let queue_deadline = (Instant::now() + self.0.wait).min(deadline);
        let active = tokio::time::timeout_at(queue_deadline, self.0.active.clone().acquire_owned())
            .await
            .map_err(|_| expired(deadline))?
            .map_err(|_| Rejection {
                error: Error::Unavailable,
                reason: "queue_closed",
            })?;
        drop(waiting);
        if Instant::now() >= deadline
            || (!self.0.wait.is_zero() && Instant::now() >= queue_deadline)
        {
            return Err(expired(deadline));
        }
        self.0.record("active");
        Ok(Permit {
            active: Some(active),
            resident,
        })
    }
}

impl Drop for Waiting {
    fn drop(&mut self) {
        self.0.waiting.fetch_sub(1, Ordering::Relaxed);
        self.0.record("waiting_finished");
    }
}

impl Drop for Resident {
    fn drop(&mut self) {
        self.permit.take();
        self.inner.record("released");
    }
}

impl Drop for Permit {
    fn drop(&mut self) {
        self.active.take();
        self.resident.inner.record("execution_finished");
    }
}
