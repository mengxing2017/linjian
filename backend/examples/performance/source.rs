use super::Failure;
use linjian_api::{
    bootstrap,
    business::Actor,
    source_access::{
        configuration::ConnectionConfig,
        north::local::{BindingInput, ConnectionInput},
    },
};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

pub fn test_origin(origin: &str) -> Result<(), Failure> {
    let parsed = url::Url::parse(origin)?;
    if parsed.scheme() != "https"
        || !parsed
            .host_str()
            .is_some_and(|host| host.ends_with(".test"))
        || parsed.origin().ascii_serialization() != origin
    {
        return Err("source fixture requires an explicitly confirmed HTTPS .test origin".into());
    }
    Ok(())
}

pub async fn bind(
    pool: &PgPool,
    school: Uuid,
    origin: &str,
    route: String,
) -> Result<Value, Failure> {
    test_origin(origin)?;
    let config = ConnectionConfig::from_env()
        .map_err(|error| std::io::Error::other(error.0))?
        .ok_or("explicit source environment configuration required")?;
    if config.origin != origin {
        return Err("source environment origin does not match explicit confirmation".into());
    }
    let actor: Value = sqlx::query_scalar("SELECT jsonb_build_object('id',id,'username',username,'display_name',display_name,'platform_admin',platform_admin,'bound_school_id',bound_school_id,'grants','[]'::jsonb) FROM accounts WHERE id=md5('linjian-perf-moderator')::uuid AND platform_admin")
        .fetch_one(pool).await?;
    let actor: Actor = serde_json::from_value(actor)?;
    let owned: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM linjian_perf_accounts WHERE school_id=$1)")
            .bind(school)
            .fetch_one(pool)
            .await?;
    if !owned {
        return Err("only a fixture-owned school may be bound".into());
    }
    let app = bootstrap::build_application(pool.clone(), bootstrap::Options::local());
    app.source_connections
        .save(&actor, ConnectionInput {})
        .await
        .map_err(|error| std::io::Error::other(error.0))?;
    let revision: Option<i64> =
        sqlx::query_scalar("SELECT revision FROM school_source_bindings WHERE school_id=$1")
            .bind(school)
            .fetch_optional(pool)
            .await?;
    let binding = app
        .source_school_bindings
        .bind(
            &actor,
            school,
            BindingInput {
                route_id: route,
                active: true,
            },
            revision.unwrap_or(0),
        )
        .await
        .map_err(|error| std::io::Error::other(error.0))?;
    Ok(
        json!({"binding":binding,"source_atomicity":"NOT_VERIFIED","source_recovery":"NOT_VERIFIED"}),
    )
}

pub async fn snapshot(pool: &PgPool, post: Uuid) -> Result<Value, Failure> {
    let owned: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM posts post JOIN linjian_perf_accounts account ON account.account_id=post.author_id WHERE post.id=$1)")
        .bind(post).fetch_one(pool).await?;
    if !owned {
        return Err("only fixture-owned post evidence is allowed".into());
    }
    Ok(sqlx::query_scalar(include_str!("source_snapshot.sql"))
        .bind(post)
        .fetch_one(pool)
        .await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_fixture_never_accepts_a_production_or_plaintext_origin() {
        assert!(test_origin("https://source.linjian.test").is_ok());
        for origin in [
            "https://production.example.com",
            "http://source.test",
            "https://source.test/path",
            "https://source.test/",
        ] {
            assert!(test_origin(origin).is_err());
        }
    }
}
