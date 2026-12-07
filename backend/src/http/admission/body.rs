use super::queue;
use axum::{body::Body, response::Response};
use http_body::{Body as HttpBody, Frame, SizeHint};
use std::{
    future::Future,
    pin::Pin,
    task::{Context, Poll},
};
use tokio::{
    sync::OwnedSemaphorePermit,
    time::{Instant, Sleep},
};

pub(super) struct AdmittedBody {
    body: Body,
    permits: Vec<OwnedSemaphorePermit>,
    queued: Option<queue::Permit>,
    deadline: Pin<Box<Sleep>>,
    started: Instant,
    headers: Instant,
    route: String,
    class: &'static str,
    status: u16,
    finished: bool,
}

pub(super) struct Completion {
    pub started: Instant,
    pub headers: Instant,
    pub deadline: Instant,
    pub route: String,
    pub class: &'static str,
}

impl AdmittedBody {
    pub(super) fn wrap(
        response: Response,
        permits: Vec<OwnedSemaphorePermit>,
        queued: Option<queue::Permit>,
        completion: Completion,
    ) -> Response {
        let (parts, body) = response.into_parts();
        let status = parts.status.as_u16();
        Response::from_parts(
            parts,
            Body::new(Self {
                body,
                permits,
                queued,
                deadline: Box::pin(tokio::time::sleep_until(completion.deadline)),
                started: completion.started,
                headers: completion.headers,
                route: completion.route,
                class: completion.class,
                status,
                finished: false,
            }),
        )
    }

    fn finish(&mut self, outcome: &'static str) {
        if self.finished {
            return;
        }
        self.finished = true;
        crate::observability::performance::http_finished(
            self.class,
            &self.route,
            self.status,
            outcome,
            self.started.elapsed(),
        );
        self.body = Body::empty();
        self.permits.clear();
        self.queued.take();
        tracing::info!(
            class = self.class,
            route = self.route,
            status = self.status,
            outcome,
            elapsed_ms = self.started.elapsed().as_millis() as u64,
            body_ms = self.headers.elapsed().as_millis() as u64,
            "http response body finished"
        );
    }
}

impl HttpBody for AdmittedBody {
    type Data = axum::body::Bytes;
    type Error = axum::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
        if self.finished {
            return Poll::Ready(None);
        }
        if self.deadline.as_mut().poll(context).is_ready() {
            self.finish("body_timeout");
            return Poll::Ready(Some(Err(axum::Error::new(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "response body deadline exceeded",
            )))));
        }
        let frame = Pin::new(&mut self.body).poll_frame(context);
        match &frame {
            Poll::Ready(Some(Err(_))) => self.finish("body_error"),
            Poll::Ready(None) => self.finish("complete"),
            Poll::Ready(Some(Ok(_))) if self.body.is_end_stream() => self.finish("complete"),
            _ => {}
        }
        frame
    }

    fn is_end_stream(&self) -> bool {
        self.finished || self.body.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.body.size_hint()
    }
}

impl Drop for AdmittedBody {
    fn drop(&mut self) {
        let outcome = if self.body.is_end_stream() {
            "complete"
        } else {
            "body_cancelled"
        };
        self.finish(outcome);
    }
}
