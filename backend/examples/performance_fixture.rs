#[path = "performance/fixture.rs"]
mod fixture;
#[path = "performance/images.rs"]
mod images;
#[path = "performance/publication.rs"]
mod publication;
#[path = "performance/shape.rs"]
mod shape;
#[path = "performance/source.rs"]
mod source;
#[path = "performance/verification.rs"]
mod verification;

use clap::{Parser, Subcommand};
use postgresql_embedded::{BOOTSTRAP_SUPERUSER, PostgreSQL, SettingsBuilder, V17};
use std::{net::SocketAddr, path::PathBuf};
use uuid::Uuid;

type Failure = Box<dyn std::error::Error>;

#[derive(Parser)]
struct Arguments {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    BindSource {
        #[arg(long)]
        fixture_id: Uuid,
        #[arg(long)]
        school: Uuid,
        #[arg(long)]
        confirm_source_origin: String,
        #[arg(long)]
        route: String,
    },
    SourceSnapshot {
        #[arg(long)]
        fixture_id: Uuid,
        #[arg(long)]
        post: Uuid,
    },
    ImageSamples {
        #[arg(long)]
        output: PathBuf,
    },
    Prepare {
        #[arg(long)]
        output: PathBuf,
        #[arg(long)]
        base_url: String,
        #[arg(long, default_value_t = 10000)]
        users: u32,
        #[arg(long, default_value_t = 1000000)]
        posts: u32,
        #[arg(long, default_value_t = 5000000)]
        comments: u32,
        #[arg(long, default_value = "hotspot", value_parser = ["hotspot", "balanced", "single"])]
        school_distribution: String,
    },
    Local {
        #[arg(long, default_value_t = 10, value_parser = clap::value_parser!(u32).range(1..=30))]
        database_max_connections: u32,
        #[arg(long, default_value_t = 1000, value_parser = clap::value_parser!(u64).range(100..=3000))]
        database_acquire_timeout_ms: u64,
        #[arg(long)]
        output: PathBuf,
        #[arg(long, default_value = "127.0.0.1:18091")]
        bind: SocketAddr,
        #[arg(long, default_value_t = 5300)]
        users: u32,
        #[arg(long, default_value_t = 2000)]
        posts: u32,
        #[arg(long, default_value_t = 10000)]
        comments: u32,
        #[arg(long, default_value = "hotspot", value_parser = ["hotspot", "balanced", "single"])]
        school_distribution: String,
    },
    Inspect {
        #[arg(long)]
        fixture_id: Uuid,
        #[arg(long)]
        plans: bool,
    },
    Sample {
        #[arg(long)]
        fixture_id: Uuid,
    },
    Verify {
        #[arg(long)]
        fixture_id: Uuid,
        #[arg(long)]
        ledger: PathBuf,
        #[arg(long)]
        run_id: String,
    },
}

#[tokio::main]
async fn main() -> Result<(), Failure> {
    if std::env::var("LINJIAN_PERF_ENABLED").as_deref() != Ok("1") {
        return Err("performance tools require LINJIAN_PERF_ENABLED=1".into());
    }
    match Arguments::parse().command {
        Command::BindSource {
            fixture_id,
            school,
            confirm_source_origin,
            route,
        } => {
            let pool = fixture::connect().await?;
            fixture::require_marker(&pool, fixture_id).await?;
            println!(
                "{}",
                source::bind(&pool, school, &confirm_source_origin, route).await?
            );
            pool.close().await;
        }
        Command::SourceSnapshot { fixture_id, post } => {
            let pool = fixture::connect().await?;
            fixture::require_marker(&pool, fixture_id).await?;
            println!("{}", source::snapshot(&pool, post).await?);
            pool.close().await;
        }
        Command::ImageSamples { output } => images::samples(&output)?,
        Command::Prepare {
            output,
            base_url,
            users,
            posts,
            comments,
            school_distribution,
        } => {
            let pool = fixture::connect().await?;
            fixture::prepare(
                &pool,
                &output,
                &base_url,
                users,
                posts,
                comments,
                &school_distribution,
            )
            .await?;
            pool.close().await;
        }
        Command::Local {
            database_max_connections,
            database_acquire_timeout_ms,
            output,
            bind,
            users,
            posts,
            comments,
            school_distribution,
        } => {
            if !bind.ip().is_loopback() || bind.port() == 0 {
                return Err("local probe requires a fixed loopback bind address".into());
            }
            if std::env::var("LINJIAN_PERF_CONFIRM_TARGET").as_deref() != Ok("linjian_perf_local") {
                return Err("confirm the disposable linjian_perf_local database".into());
            }
            let mut postgres = PostgreSQL::new(
                SettingsBuilder::new()
                    .host("127.0.0.1")
                    .port(0)
                    .username(BOOTSTRAP_SUPERUSER)
                    .temporary(true)
                    .version(V17.clone())
                    .build(),
            );
            postgres.setup().await?;
            postgres.start().await?;
            let result = async {
                postgres.create_database("linjian_perf_local").await?;
                let url = postgres.settings().url("linjian_perf_local");
                let pool = fixture::pool_with_options(
                    &url,
                    database_max_connections,
                    database_acquire_timeout_ms,
                )
                .await?;
                let base_url = format!("http://{bind}");
                fixture::prepare(
                    &pool,
                    &output,
                    &base_url,
                    users,
                    posts,
                    comments,
                    &school_distribution,
                )
                .await?;
                fixture::private_json(
                    &output.join("connection.json"),
                    &serde_json::json!({
                        "LINJIAN_TEST_DATABASE_URL": url,
                    }),
                )?;
                eprintln!("PERFORMANCE_FIXTURE_READY");
                linjian_api::observability::init();
                let result = linjian_api::runtime::serve(pool.clone(), bind).await;
                pool.close().await;
                result
            }
            .await;
            let stopped = postgres.stop().await;
            result?;
            stopped?;
        }
        Command::Inspect { fixture_id, plans } => {
            let pool = fixture::connect().await?;
            fixture::require_marker(&pool, fixture_id).await?;
            println!("{}", verification::inspect(&pool, plans).await?);
            pool.close().await;
        }
        Command::Sample { fixture_id } => {
            let pool = fixture::connect().await?;
            fixture::require_marker(&pool, fixture_id).await?;
            println!("{}", verification::sample(&pool).await?);
            pool.close().await;
        }
        Command::Verify {
            fixture_id,
            ledger,
            run_id,
        } => {
            let pool = fixture::connect().await?;
            fixture::require_marker(&pool, fixture_id).await?;
            let result = verification::verify(&pool, &ledger, &run_id).await?;
            println!("{result}");
            pool.close().await;
            if result["integrity_passed"] != true {
                return Err("performance ledger verification failed".into());
            }
        }
    }
    Ok(())
}
