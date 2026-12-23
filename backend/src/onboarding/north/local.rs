use crate::{
    business::{Result, require, text},
    identity::south::port::MiniappIdentityProvider,
    onboarding::{
        domain::Command,
        south::{adapter::postgres::Repository, port::Store},
    },
    statistics::north::local::Activity,
};
use serde_json::Value;
#[derive(Clone)]
pub struct Service<R: Store = Repository>(R, Activity);
impl Service<Repository> {
    pub async fn cleanup(&self) -> Result<()> {
        self.0.cleanup().await
    }
}
impl<R: Store> Service<R> {
    pub fn new(store: R, activity: Activity) -> Self {
        Self(store, activity)
    }
    pub async fn upload_avatar(
        &self,
        ticket: &str,
        bytes: Vec<u8>,
        key: uuid::Uuid,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Value> {
        Command {
            ticket: ticket.into(),
            acceptances: vec![],
            school_id: None,
            request_key: None,
            profile: None,
        }
        .validate()?;
        self.0.upload_avatar(ticket, bytes, key, files).await
    }
    pub async fn start(&self, app: &str, openid: &str) -> Result<Value> {
        self.0.start(app, openid).await
    }
    pub async fn start_with_code(
        &self,
        code: &str,
        provider: &impl MiniappIdentityProvider,
    ) -> Result<Value> {
        let (app, openid) = provider.exchange(&text(code, 1, 256)?).await?;
        self.start(&app, &openid).await
    }
    pub async fn command(&self, action: &str, input: Command) -> Result<Value> {
        require(
            matches!(action, "status" | "confirm" | "complete" | "cancel"),
            "未知入驻操作",
        )?;
        input.validate()?;
        let outcome = self.0.command(action, input).await?;
        if let Some(login) = outcome.login {
            self.1.record(
                login.account,
                Some(login.school),
                "login",
                Some(login.event),
                None,
            );
        }
        Ok(outcome.response)
    }
    pub async fn schools(&self, query: &str, page: i64) -> Result<Vec<Value>> {
        require(
            query.chars().count() <= 100 && (1..=10000).contains(&page),
            "学校搜索条件不合法",
        )?;
        self.0.schools(query, page).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        business::Error,
        media::south::adapter::filesystem::Files,
        onboarding::domain::{CommandOutcome, LoginActivity},
        statistics::{domain::ActivityEvent, south::port::ActivityRecorder},
    };
    use std::sync::{Arc, Mutex};
    use uuid::Uuid;

    #[derive(Clone)]
    struct OnboardingStore {
        account: Uuid,
        school: Uuid,
    }

    impl Store for OnboardingStore {
        async fn upload_avatar(&self, _: &str, _: Vec<u8>, _: Uuid, _: Files) -> Result<Value> {
            unreachable!()
        }

        async fn start(&self, _: &str, _: &str) -> Result<Value> {
            unreachable!()
        }

        async fn command(&self, action: &str, input: Command) -> Result<CommandOutcome> {
            if action != "complete" {
                return Ok(serde_json::json!({"state": "school_required"}).into());
            }
            let event = input.request_key.ok_or(Error::Conflict)?;
            Ok(CommandOutcome {
                response: serde_json::json!({"state": "ready"}),
                login: Some(LoginActivity {
                    account: self.account,
                    school: self.school,
                    event,
                }),
            })
        }

        async fn schools(&self, _: &str, _: i64) -> Result<Vec<Value>> {
            unreachable!()
        }
    }

    struct EventLog(Arc<Mutex<Vec<ActivityEvent>>>);

    impl ActivityRecorder for EventLog {
        fn record(&self, event: ActivityEvent) {
            self.0.lock().unwrap().push(event);
        }
    }

    #[tokio::test]
    async fn completion_records_typed_login_activity_with_stable_retry_id() {
        let account = Uuid::new_v4();
        let school = Uuid::new_v4();
        let request_key = Uuid::new_v4();
        let events = Arc::new(Mutex::new(Vec::new()));
        let service = Service::new(
            OnboardingStore { account, school },
            Activity::new(EventLog(events.clone())),
        );
        let input = |request_key| Command {
            ticket: "a".repeat(64),
            acceptances: vec![],
            school_id: Some(school),
            request_key,
            profile: None,
        };

        assert!(matches!(
            service.command("complete", input(None)).await,
            Err(Error::Conflict)
        ));
        service
            .command("confirm", input(Some(request_key)))
            .await
            .unwrap();
        assert!(events.lock().unwrap().is_empty());
        for _ in 0..2 {
            let response = service
                .command("complete", input(Some(request_key)))
                .await
                .unwrap();
            assert_eq!(response, serde_json::json!({"state": "ready"}));
        }
        let recorded = events.lock().unwrap();
        assert_eq!(recorded.len(), 2);
        for event in recorded.iter() {
            assert_eq!(event.event_id, request_key);
            assert_eq!(event.account_id, account);
            assert_eq!(event.school_id, Some(school));
            assert_eq!(event.kind, "login");
        }
    }
}
