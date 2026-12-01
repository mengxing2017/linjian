use crate::{
    audit::south::port::AuditQueryStore,
    business::{Actor, Page, Result},
};
use serde_json::Value;
use uuid::Uuid;

#[derive(Clone)]
pub struct Service<Store> {
    store: Store,
}

impl<Store: AuditQueryStore> Service<Store> {
    pub fn new(store: Store) -> Self {
        Self { store }
    }

    pub async fn list(&self, actor: &Actor, school: Uuid, page: &Page) -> Result<Vec<Value>> {
        actor.platform()?;
        let (limit, offset) = page.fetch_bounds()?;
        self.store.list(school, limit, offset).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::business::{Error, Grant, SessionKind};
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct QueryStore {
        calls: Arc<Mutex<Vec<(Uuid, i64, i64)>>>,
    }

    impl AuditQueryStore for QueryStore {
        async fn list(&self, school: Uuid, limit: i64, offset: i64) -> Result<Vec<Value>> {
            self.calls.lock().unwrap().push((school, limit, offset));
            Ok(vec![json!({"school_id": school})])
        }
    }

    fn actor(platform_admin: bool) -> Actor {
        serde_json::from_value(json!({
            "id": Uuid::new_v4(),
            "username": "audit-reader",
            "display_name": "审计查询",
            "platform_admin": platform_admin,
            "bound_school_id": null,
            "grants": []
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn platform_query_preserves_school_scope_and_fetch_bounds() {
        let store = QueryStore::default();
        let service = Service::new(store.clone());
        let school = Uuid::new_v4();
        let page = Page {
            page: Some(3),
            page_size: Some(20),
            ..Default::default()
        };
        let rows = service.list(&actor(true), school, &page).await.unwrap();
        assert_eq!(rows, vec![json!({"school_id": school})]);
        assert_eq!(*store.calls.lock().unwrap(), vec![(school, 21, 40)]);
    }

    #[tokio::test]
    async fn school_roles_and_miniapp_sessions_cannot_query_audit() {
        let store = QueryStore::default();
        let service = Service::new(store.clone());
        let school = Uuid::new_v4();
        for role in ["admin", "operator", "member"] {
            let mut reader = actor(false);
            reader.grants.push(Grant {
                school_id: school,
                role: role.into(),
            });
            assert!(matches!(
                service.list(&reader, school, &Page::default()).await,
                Err(Error::Forbidden)
            ));
        }
        let mut miniapp = actor(true);
        miniapp.session_kind = SessionKind::Miniapp;
        assert!(matches!(
            service.list(&miniapp, school, &Page::default()).await,
            Err(Error::Forbidden)
        ));
        assert!(store.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn invalid_pagination_does_not_reach_the_repository() {
        let store = QueryStore::default();
        let service = Service::new(store.clone());
        let page = Page {
            page: Some(0),
            ..Default::default()
        };
        assert!(matches!(
            service.list(&actor(true), Uuid::new_v4(), &page).await,
            Err(Error::Invalid(_))
        ));
        assert!(store.calls.lock().unwrap().is_empty());
    }
}
