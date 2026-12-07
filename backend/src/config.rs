pub mod http_admission;
pub mod origins;
use std::{net::SocketAddr, time::Duration};

use clap::Parser;
use sqlx::{
    PgPool,
    postgres::{PgConnectOptions, PgSslMode},
};

pub fn optional_env(name: &str) -> Result<Option<String>, String> {
    match std::env::var(name) {
        Ok(value) => Ok(Some(value)),
        Err(std::env::VarError::NotPresent) => Ok(None),
        Err(std::env::VarError::NotUnicode(_)) => Err(format!("{name} must be valid Unicode")),
    }
}

#[derive(Parser)]
#[command(name = "linjian-api", version, about = "Linjian HTTP API")]
pub struct Config {
    /// Read a new administrator password from stdin; exits without starting HTTP.
    #[arg(long)]
    pub create_admin: Option<String>,

    #[arg(long, env = "LINJIAN_BIND_ADDR", default_value = "0.0.0.0:8080")]
    pub bind_addr: SocketAddr,
    #[arg(long, env = "LINJIAN_DATABASE_URL", hide_env_values = true)]
    database_url: Option<String>,
    #[arg(long, env = "LINJIAN_DATABASE_HOST", default_value = "127.0.0.1")]
    database_host: String,
    #[arg(long, env = "LINJIAN_DATABASE_PORT", default_value_t = 5432)]
    database_port: u16,
    #[arg(long, env = "LINJIAN_DATABASE_NAME", default_value = "linjian")]
    database_name: String,
    #[arg(long, env = "LINJIAN_DATABASE_USER", default_value = "linjian")]
    database_user: String,
    #[arg(
        long,
        env = "LINJIAN_DATABASE_PASSWORD",
        hide_env_values = true,
        required_unless_present = "database_url"
    )]
    database_password: Option<String>,
    #[arg(long, env = "LINJIAN_DATABASE_SSL_MODE", default_value = "prefer")]
    database_ssl_mode: PgSslMode,
    #[arg(long, env = "LINJIAN_DATABASE_MAX_CONNECTIONS", default_value_t = 10, value_parser = clap::value_parser!(u32).range(1..=50))]
    database_max_connections: u32,
    #[arg(long, env = "LINJIAN_DATABASE_INSTANCE_COUNT", default_value_t = 1, value_parser = clap::value_parser!(u32).range(1..=50))]
    database_instance_count: u32,
    #[arg(long, env = "LINJIAN_DATABASE_CONNECTION_BUDGET", default_value_t = 50, value_parser = clap::value_parser!(u32).range(1..=50))]
    database_connection_budget: u32,
    #[arg(long, env = "LINJIAN_DATABASE_RESERVED_CONNECTIONS", default_value_t = 2, value_parser = clap::value_parser!(u32).range(0..=49))]
    database_reserved_connections: u32,
    #[arg(long, env = "LINJIAN_DATABASE_ACQUIRE_TIMEOUT_MS", default_value_t = 1000, value_parser = clap::value_parser!(u32).range(100..=3000))]
    database_acquire_timeout_ms: u32,
    #[arg(long, env = "LINJIAN_DATABASE_STATEMENT_TIMEOUT_MS", default_value_t = 15000, value_parser = clap::value_parser!(u32).range(1000..=120000))]
    database_statement_timeout_ms: u32,
    #[arg(long, env = "LINJIAN_DATABASE_LOCK_TIMEOUT_MS", default_value_t = 2000, value_parser = clap::value_parser!(u32).range(100..=30000))]
    database_lock_timeout_ms: u32,
}

impl Config {
    fn validate_connection_budget(&self) -> Result<(), sqlx::Error> {
        if self.database_max_connections * self.database_instance_count
            + self.database_reserved_connections
            > self.database_connection_budget
        {
            return Err(sqlx::Error::Configuration("Linjian pools plus reserved connections exceed LINJIAN_DATABASE_CONNECTION_BUDGET (maximum 50)".into()));
        }
        Ok(())
    }

    pub async fn connect(&self) -> Result<PgPool, sqlx::Error> {
        self.validate_connection_budget()?;
        let options = match &self.database_url {
            Some(url) => url.parse::<PgConnectOptions>()?,
            None => PgConnectOptions::new()
                .host(&self.database_host)
                .port(self.database_port)
                .database(&self.database_name)
                .username(&self.database_user)
                .password(self.database_password.as_deref().unwrap_or_default())
                .ssl_mode(self.database_ssl_mode),
        };
        crate::observability::database::pool_options(
            self.database_max_connections,
            Duration::from_millis(self.database_acquire_timeout_ms.into()),
        )
        .connect_with(options.options([
            (
                "statement_timeout",
                format!("{}ms", self.database_statement_timeout_ms),
            ),
            (
                "lock_timeout",
                format!("{}ms", self.database_lock_timeout_ms),
            ),
            ("idle_in_transaction_session_timeout", "30s".to_owned()),
        ]))
        .await
    }
}

#[cfg(test)]
mod connection_budget_tests {
    use super::*;

    fn config(arguments: &[&str]) -> Result<Config, clap::Error> {
        Config::try_parse_from(
            [
                "linjian",
                "--database-url",
                "postgres://localhost/linjian_test",
            ]
            .into_iter()
            .chain(arguments.iter().copied()),
        )
    }

    #[test]
    fn pool_defaults_and_total_budget_are_bounded() {
        let defaults = config(&[]).unwrap();
        assert_eq!(defaults.database_max_connections, 10);
        assert_eq!(defaults.database_acquire_timeout_ms, 1000);
        defaults.validate_connection_budget().unwrap();
        for maximum in ["0", "51", "100"] {
            assert!(config(&["--database-max-connections", maximum]).is_err());
        }
        assert!(
            config(&[
                "--database-max-connections",
                "30",
                "--database-instance-count",
                "2"
            ])
            .unwrap()
            .validate_connection_budget()
            .is_err()
        );
        config(&[
            "--database-max-connections",
            "20",
            "--database-instance-count",
            "2",
        ])
        .unwrap()
        .validate_connection_budget()
        .unwrap();
        config(&[
            "--database-max-connections",
            "50",
            "--database-reserved-connections",
            "0",
        ])
        .unwrap()
        .validate_connection_budget()
        .unwrap();
    }
}
