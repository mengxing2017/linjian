use super::{connections::authenticated_caller, *};
use crate::{
    business::Actor,
    source_access::{
        configuration::ConnectionConfig,
        domain::Result,
        south::port::{CredentialStore, SchoolBindingStore, SourceVerifier},
    },
};
use serde_json::{Value, json};
use uuid::Uuid;
#[test]
fn verification_accepts_no_browser_credential_configuration() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../api-contract/fixtures/source-connection-input.json"
    ))
    .unwrap();
    let attrs = fixture["data"]["attributes"].clone();
    let input: ConnectionInput = serde_json::from_value(attrs.clone()).unwrap();
    assert_eq!(serde_json::to_value(input).unwrap(), attrs);
    for field in ["source_id", "key_id", "secret", "origin", "id"] {
        let mut invalid = attrs.clone();
        invalid[field] = json!("injected");
        assert!(serde_json::from_value::<ConnectionInput>(invalid).is_err());
    }
}
#[test]
fn school_route_input_does_not_accept_a_connection_choice() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../api-contract/fixtures/school-source-binding-input.json"
    ))
    .unwrap();
    let attrs = fixture["data"]["attributes"].clone();
    let input: BindingInput = serde_json::from_value(attrs.clone()).unwrap();
    assert_eq!(serde_json::to_value(input).unwrap(), attrs);
    let mut invalid = attrs;
    invalid["connection_id"] = json!(Uuid::nil());
    assert!(serde_json::from_value::<BindingInput>(invalid).is_err());
}
#[test]
fn school_route_is_a_single_optional_binding() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../api-contract/fixtures/school-source-binding.json"
    ))
    .unwrap();
    let actual = SchoolRouteSettings {
        backlog: Default::default(),
        binding: Some(SchoolRoute {
            id: "20000000-0000-0000-0000-000000000031".parse().unwrap(),
            route_id: "school-route-1".into(),
            active: true,
            revision: 2,
            checked_at: None,
            updated_at: "2026-11-09T00:00:00Z".parse().unwrap(),
        }),
    };
    assert_eq!(
        serde_json::to_value(actual).unwrap(),
        fixture["data"]["attributes"]
    );
    assert_eq!(
        serde_json::to_value(SchoolRouteSettings {
            binding: None,
            backlog: Default::default()
        })
        .unwrap(),
        json!({"binding":null})
    );
}
#[test]
fn settings_fixture_contains_no_secret() {
    let actual = ConnectionSettings {
        configured: true,
        origin: Some("https://keeper.example.com".into()),
        key_id: Some("key-example".into()),
        connection: None,
    };
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../../api-contract/fixtures/source-connection-settings.json"
    ))
    .unwrap();
    assert_eq!(
        serde_json::to_value(actual).unwrap(),
        fixture["data"]["attributes"]
    );
}
#[test]
fn caller_identity_is_discovered_only_from_authenticated_metadata() {
    let id = Uuid::new_v4();
    assert_eq!(authenticated_caller(&json!({"source_id":id})).unwrap(), id);
    for metadata in [
        json!({}),
        json!({"source_id":"invalid"}),
        json!({"source_id":null}),
    ] {
        assert_eq!(
            authenticated_caller(&metadata).err().unwrap().0,
            "protocol_error"
        );
    }
}

struct ExistingBinding {
    school: Uuid,
    connection: Uuid,
}

impl CredentialStore for ExistingBinding {
    async fn load_material(&self, _id: Uuid) -> Result<String> {
        panic!("disabling must not load credentials")
    }
}

impl SchoolBindingStore for ExistingBinding {
    async fn bindings(&self, _actor: &Actor, _school: Uuid) -> Result<SchoolRouteSettings> {
        unreachable!()
    }

    async fn school_connection(&self, school: Uuid) -> Result<Option<Uuid>> {
        assert_eq!(school, self.school);
        Ok(Some(self.connection))
    }

    async fn configured_connection(&self, _config: &ConnectionConfig) -> Result<Option<Value>> {
        panic!("disabling must not need the current connection configuration")
    }

    async fn connection(&self, id: Uuid) -> Result<Value> {
        assert_eq!(id, self.connection);
        Ok(json!({"revision": 12}))
    }

    async fn bind(
        &self,
        _actor: &Actor,
        school: Uuid,
        connection: Uuid,
        input: BindingInput,
        expected: i64,
        connection_revision: i64,
    ) -> Result<Value> {
        assert_eq!((school, connection), (self.school, self.connection));
        assert_eq!((expected, connection_revision), (8, 12));
        assert!(!input.active);
        Ok(json!({"active": false, "revision": 9}))
    }
}

struct NoUpstream;

impl SourceVerifier for NoUpstream {
    async fn check(
        &self,
        _origin: &str,
        _key: &str,
        _material: &str,
        _endpoint: &str,
        _route: Option<&str>,
    ) -> Result<Value> {
        panic!("disabling must not contact upstream")
    }
}

#[tokio::test]
async fn disabling_a_school_binding_uses_the_existing_connection_without_upstream() {
    let school = Uuid::new_v4();
    let actor: Actor = serde_json::from_value(json!({
        "id": Uuid::new_v4(),
        "username": "source-admin",
        "display_name": "来源管理员",
        "platform_admin": true,
        "bound_school_id": null,
        "grants": []
    }))
    .unwrap();
    let service = school_bindings::Service::new(
        ExistingBinding {
            school,
            connection: Uuid::new_v4(),
        },
        NoUpstream,
        || panic!("disabling must not load configuration"),
    );
    let result = service
        .bind(
            &actor,
            school,
            BindingInput {
                route_id: "school-route-1".into(),
                active: false,
            },
            8,
        )
        .await
        .unwrap();
    assert_eq!(result, json!({"active": false, "revision": 9}));
}
