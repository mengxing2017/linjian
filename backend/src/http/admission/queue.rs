use crate::business::Error;
use futures_util::task::AtomicWaker;
use std::sync::{
    Arc, OnceLock, Weak,
    atomic::{AtomicUsize, Ordering},
};
use std::{
    future::{Ready, ready},
    io,
    task::{Context, Poll},
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, TryAcquireError},
    time::{Duration, Instant},
};
use tower::{Service, ServiceExt, buffer::Buffer, load_shed::LoadShed};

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
    buffer: OnceLock<Buffer<(), Ready<Result<Active, io::Error>>>>,
    wake: Arc<AtomicWaker>,
}

struct Gate {
    semaphore: Arc<Semaphore>,
    wake: Arc<AtomicWaker>,
    reserved: Option<Active>,
    owner: Weak<Inner>,
}

struct Active {
    permit: Option<OwnedSemaphorePermit>,
    wake: Arc<AtomicWaker>,
    owner: Weak<Inner>,
}

impl Drop for Active {
    fn drop(&mut self) {
        self.permit.take();
        self.wake.wake();
        if let Some(inner) = self.owner.upgrade() {
            inner.record("slot_returned");
        }
    }
}

impl Service<()> for Gate {
    type Response = Active;
    type Error = io::Error;
    type Future = Ready<Result<Self::Response, Self::Error>>;

    fn poll_ready(&mut self, context: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        if self.reserved.is_some() {
            return Poll::Ready(Ok(()));
        }
        self.wake.register(context.waker());
        match self.semaphore.clone().try_acquire_owned() {
            Ok(permit) => {
                self.reserved = Some(Active {
                    permit: Some(permit),
                    wake: self.wake.clone(),
                    owner: self.owner.clone(),
                });
                Poll::Ready(Ok(()))
            }
            Err(TryAcquireError::NoPermits) => Poll::Pending,
            Err(TryAcquireError::Closed) => {
                Poll::Ready(Err(io::Error::other("admission queue closed")))
            }
        }
    }

    fn call(&mut self, _: ()) -> Self::Future {
        ready(
            self.reserved
                .take()
                .ok_or_else(|| io::Error::other("admission permit unavailable")),
        )
    }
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
    active: Option<Active>,
    _resident: Resident,
}

struct Resident {
    permit: Option<OwnedSemaphorePermit>,
    inner: Arc<Inner>,
}

struct Waiting(Arc<Inner>);

impl Inner {
    fn record(&self, event: &'static str) {
        for (state, count) in [
            (
                "active",
                self.active_limit - self.active.available_permits(),
            ),
            (
                "resident",
                self.resident_limit - self.resident.available_permits(),
            ),
            ("waiting", self.waiting.load(Ordering::Relaxed)),
        ] {
            metrics::gauge!("linjian_http_admission_occupancy", "class" => self.class, "state" => state).set(count as f64);
        }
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
        self.0.wake.wake();
    }

    pub(super) fn new(class: &'static str, active: usize, extra: usize, wait: Duration) -> Self {
        assert!(active > 0);
        metrics::gauge!("linjian_http_admission_limit", "class" => class, "state" => "active")
            .set(active as f64);
        metrics::gauge!("linjian_http_admission_limit", "class" => class, "state" => "resident")
            .set((active + extra) as f64);
        Self(Arc::new(Inner {
            class,
            active: Arc::new(Semaphore::new(active)),
            resident: Arc::new(Semaphore::new(active + extra)),
            active_limit: active,
            resident_limit: active + extra,
            waiting: AtomicUsize::new(0),
            wait: if extra == 0 { Duration::ZERO } else { wait },
            buffer: OnceLock::new(),
            wake: Arc::new(AtomicWaker::new()),
        }))
    }

    pub(super) async fn enter(&self, deadline: Instant) -> Result<Permit, Rejection> {
        if Instant::now() >= deadline {
            return Err(expired(deadline));
        }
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
        let active = if self.0.wait.is_zero() {
            self.0
                .active
                .clone()
                .try_acquire_owned()
                .map(|permit| Active {
                    permit: Some(permit),
                    wake: self.0.wake.clone(),
                    owner: Arc::downgrade(&self.0),
                })
                .map_err(|error| Rejection {
                    error: if matches!(error, TryAcquireError::Closed) {
                        Error::Unavailable
                    } else {
                        Error::RateLimited
                    },
                    reason: if matches!(error, TryAcquireError::Closed) {
                        "queue_closed"
                    } else {
                        "active_full"
                    },
                })?
        } else {
            let buffer = self.0.buffer.get_or_init(|| {
                Buffer::new(
                    Gate {
                        semaphore: self.0.active.clone(),
                        wake: self.0.wake.clone(),
                        owner: Arc::downgrade(&self.0),
                        reserved: None,
                    },
                    self.0.resident_limit,
                )
            });
            tokio::time::timeout_at(queue_deadline, LoadShed::new(buffer.clone()).oneshot(()))
                .await
                .map_err(|_| expired(deadline))?
                .map_err(|error| Rejection {
                    error: if error.is::<tower::load_shed::error::Overloaded>() {
                        Error::RateLimited
                    } else {
                        Error::Unavailable
                    },
                    reason: if error.is::<tower::load_shed::error::Overloaded>() {
                        "buffer_full"
                    } else {
                        "queue_closed"
                    },
                })?
        };
        drop(waiting);
        if Instant::now() >= deadline
            || (!self.0.wait.is_zero() && Instant::now() >= queue_deadline)
        {
            return Err(expired(deadline));
        }
        self.0.record("active");
        Ok(Permit {
            active: Some(active),
            _resident: resident,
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
    }
}
