use std::net::SocketAddr;

use sqlx::PgPool;
use tracing::info;

use crate::{bootstrap, database, http};

/// Shared startup path for the production binary and local embedded-PG example.
/// The caller owns the pool and closes it, including when startup fails.
pub async fn serve(pool: PgPool, bind_addr: SocketAddr) -> Result<(), Box<dyn std::error::Error>> {
    serve_inner(pool, bind_addr, false).await
}

/// Local temporary-database entry; automatically provisions a development admin.
pub async fn serve_embedded(
    pool: PgPool,
    bind_addr: SocketAddr,
) -> Result<(), Box<dyn std::error::Error>> {
    if !bind_addr.ip().is_loopback() {
        return Err("embedded development API must bind to a loopback address".into());
    }
    serve_inner(pool, bind_addr, true).await
}

async fn serve_inner(
    pool: PgPool,
    bind_addr: SocketAddr,
    embedded: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    crate::observability::performance::install()?;
    if let Some(value) = crate::config::optional_env("LINJIAN_IDENTITY_FINGERPRINT_KEYS")
        .map_err(std::io::Error::other)?
        && !value.trim().is_empty()
    {
        crate::identity::south::adapter::identity_fingerprint::Fingerprint::parse_configuration(
            &value,
        )
        .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidInput, message))?;
    }
    crate::source_access::configuration::ConnectionConfig::from_env()
        .map_err(|fault| std::io::Error::new(std::io::ErrorKind::InvalidInput, match fault.0 {
            "wekeeper_origin_invalid" => "LINJIAN_WEKEEPER_ORIGIN must be a canonical HTTPS origin without credentials, path, query or fragment",
            "wekeeper_key_id_invalid" => "LINJIAN_WEKEEPER_KEY_ID must contain 1–128 ASCII letters, digits, hyphens or underscores",
            "wekeeper_secret_invalid" => "LINJIAN_WEKEEPER_SECRET must be unpadded base64url encoding of at least 32 bytes",
            "wekeeper_configuration_incomplete" => "LINJIAN_WEKEEPER_ORIGIN, LINJIAN_WEKEEPER_KEY_ID and LINJIAN_WEKEEPER_SECRET must all be set or all be empty",
            message => message,
        }))?;
    crate::content_publication::domain::Policy::from_env()?;
    let concurrency = crate::config::optional_env("LINJIAN_MINIAPP_PREPARATION_CONCURRENCY")
        .map_err(std::io::Error::other)?
        .unwrap_or_else(|| "2".into())
        .parse::<usize>()
        .map_err(
            |_| "LINJIAN_MINIAPP_PREPARATION_CONCURRENCY must be an integer between 1 and 16",
        )?;
    if !(1..=16).contains(&concurrency) {
        return Err("LINJIAN_MINIAPP_PREPARATION_CONCURRENCY must be between 1 and 16".into());
    }
    let boolean = |name: &str, default: bool| -> Result<bool, String> {
        crate::config::optional_env(name)?
            .map(|value| {
                value
                    .parse::<bool>()
                    .map_err(|_| format!("{name} must be true or false"))
            })
            .unwrap_or(Ok(default))
    };
    boolean("LINJIAN_MINIAPP_SOURCE_ENABLED", true).map_err(std::io::Error::other)?;
    let local =
        boolean("LINJIAN_INSECURE_LOCAL_AUTH", false).map_err(std::io::Error::other)? || embedded;
    let files = crate::media::south::adapter::filesystem::Files::open_for_startup(
        if embedded {
            crate::media::config::Config::from_env_with_root(
                std::env::temp_dir().join("linjian-media"),
            )
        } else {
            crate::media::config::Config::from_env()
        }
        .map_err(std::io::Error::other)?,
    )?;
    info!(directory = %files.config.storage.filesystem_root.display(), "media file storage initialized");
    let options = if embedded
        && [
            "LINJIAN_ADMIN_WEB_ORIGIN",
            "LINJIAN_BROWSER_ORIGINS",
            "LINJIAN_OFFICIAL_ACCOUNT_WEB_ORIGIN",
            "LINJIAN_COMMUNITY_WEB_ORIGIN",
            "LINJIAN_API_PUBLIC_ORIGIN",
        ]
        .iter()
        .all(|key| std::env::var_os(key).is_none())
    {
        let settings = crate::school_changes::south::adapter::postgres::Settings::from_env(&files)?;
        let mut options = bootstrap::Options::local_with_storage(files, settings);
        options.http_admission =
            crate::config::http_admission::Mode::from_env().map_err(std::io::Error::other)?;
        options.http_queues =
            crate::config::http_admission::Queues::from_env().map_err(std::io::Error::other)?;
        options.post_read_cache =
            crate::community::south::adapter::postgres::PostReadCacheSettings::from_env(
                &options.files.config.storage.filesystem_root,
                options.files.store_id,
            )
            .map_err(std::io::Error::other)?;
        options
    } else {
        bootstrap::Options::from_env_with_files(local, files).map_err(std::io::Error::other)?
    };
    database::migrate(&pool).await?;
    let wrong_store:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM file_assets WHERE state IN ('ready','uploading') AND store_id<>$1)").bind(options.files.store_id).fetch_one(&pool).await?;
    if wrong_store {
        return Err("configured media volume does not match database store_id".into());
    }
    let wrong_private_store: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM miniapp_school_change_documents WHERE state IN ('ready','uploading','deleting') AND store_id<>$1)")
        .bind(options.school_changes.files.store_id).fetch_one(&pool).await?;
    if wrong_private_store {
        return Err("configured school change storage does not match database store_id; retain the existing private volume and policy configuration".into());
    }
    crate::source_access::south::adapter::postgres::Repository(pool.clone())
        .publish_environment()
        .await
        .map_err(|fault| std::io::Error::other(fault.0))?;
    let application = bootstrap::build_application(pool.clone(), options);
    let configured_password =
        crate::config::optional_env("LINJIAN_DEV_ADMIN_PASSWORD").map_err(std::io::Error::other)?;
    let generated_password = (embedded && configured_password.is_none())
        .then(|| uuid::Uuid::new_v4().simple().to_string());
    if let Some(password) = configured_password.as_ref().or(generated_password.as_ref()) {
        if !application.options.insecure_local_auth {
            return Err("development bootstrap requires LINJIAN_INSECURE_LOCAL_AUTH=true".into());
        }
        if crate::identity::south::adapter::postgres::Repository(application.pool.clone())
            .account("admin")
            .await?
            .is_none()
        {
            application
                .managed_accounts
                .bootstrap("admin", "本地管理员", password, true)
                .await?;
        }
    }
    let listener = tokio::net::TcpListener::bind(bind_addr).await?;
    if embedded {
        if let Some(origin) = &application.options.endpoints.admin {
            eprintln!("本地管理后台：{}/admin", origin.as_str());
        }
        eprintln!("管理员用户名：admin");
        if let Some(password) = generated_password {
            eprintln!("本次临时管理员密码：{password}");
        } else {
            eprintln!("管理员密码：使用 LINJIAN_DEV_ADMIN_PASSWORD 设置的值");
        }
    }
    info!(address = %listener.local_addr()?, "Linjian API listening");
    let operation_metrics = crate::operations::south::adapter::postgres::Repository(
        application.pool.clone(),
        application.options.files.clone(),
    );
    let avatar_cleanup =
        crate::miniapp_users::south::adapter::postgres::Repository(application.pool.clone());
    let import_cleanup =
        crate::community::south::adapter::postgres::Repository::new(application.pool.clone());
    let media_cleanup = application.media.0.clone();
    let onboarding_cleanup = application.onboarding.clone();
    let direct_message_cleanup = application.dm_retention.clone();
    let session_cleanup =
        crate::identity::south::adapter::postgres::Repository(application.pool.clone());
    let lifecycle_cleanup = session_cleanup.clone();
    let lifecycle_task = tokio::spawn(async move {
        loop {
            for _ in 0..10 {
                match crate::resources::background_job(
                    crate::resources::BackgroundJob::AccountCleanup,
                    lifecycle_cleanup.cleanup_cancelled_account(),
                )
                .await
                {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(_) => {
                        tracing::warn!("account cancellation cleanup will retry");
                        break;
                    }
                }
            }
            if crate::resources::background_job(
                crate::resources::BackgroundJob::ReceiptCleanup,
                lifecycle_cleanup.cleanup_cancellation_receipts(),
            )
            .await
            .is_err()
            {
                tracing::warn!("account cancellation receipt cleanup failed");
            }
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        }
    });
    let captcha_cleanup = application.options.admin_captcha.clone();
    let onboarding_task = tokio::spawn(async move {
        loop {
            if crate::resources::background_job(
                crate::resources::BackgroundJob::SessionCleanup,
                session_cleanup.cleanup_sessions(),
            )
            .await
            .is_err()
            {
                tracing::warn!("miniapp session cleanup failed");
            }
            if captcha_cleanup.cleanup().is_err() {
                tracing::warn!("admin captcha cleanup failed; retrying later");
            }
            if crate::resources::background_job(
                crate::resources::BackgroundJob::OnboardingCleanup,
                onboarding_cleanup.cleanup(),
            )
            .await
            .is_err()
            {
                tracing::warn!("onboarding cleanup failed");
            }
            if crate::resources::background_job(
                crate::resources::BackgroundJob::DirectMessageCleanup,
                direct_message_cleanup.cleanup(),
            )
            .await
            .is_err()
            {
                tracing::warn!("direct message retention cleanup failed; retrying later");
            }
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
    });
    let verification_cleanup = application.verification_maintenance.clone();
    let verification_task = tokio::spawn(async move {
        loop {
            if crate::resources::background_job(
                crate::resources::BackgroundJob::VerificationCleanup,
                verification_cleanup.cleanup(),
            )
            .await
            .is_err()
            {
                tracing::warn!("verification cleanup failed; retrying later");
            }
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
    });
    let school_change_cleanup = application.school_changes.clone();
    let school_change_interval = application
        .options
        .school_changes
        .policy
        .cleanup_interval_seconds;
    let school_change_task = tokio::spawn(async move {
        loop {
            if crate::resources::background_job(
                crate::resources::BackgroundJob::SchoolChangeCleanup,
                school_change_cleanup.cleanup(),
            )
            .await
            .is_err()
            {
                tracing::warn!("private school change cleanup failed; retrying later");
            }
            tokio::time::sleep(std::time::Duration::from_secs(school_change_interval)).await;
        }
    });
    let artwork_worker = tokio::spawn(async move {
        loop {
            if crate::resources::background_job(
                crate::resources::BackgroundJob::MediaCleanup,
                media_cleanup.cleanup(),
            )
            .await
            .is_err()
            {
                tracing::warn!("media cleanup failed; retrying later");
            }
            if crate::resources::background_job(
                crate::resources::BackgroundJob::ImportCleanup,
                import_cleanup.cleanup_post_imports(),
            )
            .await
            .is_err()
            {
                tracing::warn!("expired post import preview cleanup failed");
            }
            if crate::resources::background_job(
                crate::resources::BackgroundJob::AvatarCleanup,
                avatar_cleanup.cleanup(),
            )
            .await
            .is_err()
            {
                tracing::warn!("miniapp private data retention cleanup failed");
            }
            if crate::resources::background_job(
                crate::resources::BackgroundJob::OperationCleanup,
                operation_metrics.cleanup_metrics(),
            )
            .await
            .is_err()
            {
                tracing::warn!("operation metric retention cleanup failed");
            }
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
    });
    let mut publication_tasks = Vec::new();
    for _ in 0..concurrency {
        crate::content_publication::domain::Policy::from_env()?;
        let publication = crate::content_publication::north::local::worker::Worker::new(
            crate::content_publication::south::adapter::postgres::Repository(
                application.pool.clone(),
            ),
        );
        let provider = crate::integrations::south::adapter::miniapp_http::Client::from_env(
            application.pool.clone(),
        )?;
        publication_tasks.push(tokio::spawn(async move {
            loop {
                match crate::resources::background_job(
                    crate::resources::BackgroundJob::Publication,
                    publication.run_with(&provider),
                )
                .await
                {
                    Ok(true) => {}
                    Ok(false) => tokio::time::sleep(std::time::Duration::from_secs(2)).await,
                    Err(_) => {
                        tracing::warn!(
                            "miniapp content preparation failed; inspect durable preparation state"
                        );
                        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    }
                }
            }
        }));
    }
    let outbox_worker = crate::outbox::north::local::delivery_worker::Worker::new(
        crate::outbox::south::adapter::postgres::Repository(application.pool.clone()),
    );
    let outbox_task = tokio::spawn(async move {
        loop {
            for _ in 0..20 {
                match crate::resources::background_job(
                    crate::resources::BackgroundJob::Outbox,
                    async {
                        outbox_worker
                            .run_with(&crate::outbox::south::adapter::delivery::HttpTransport)
                            .await
                            .map_err(|_| crate::business::Error::Unavailable)
                    },
                )
                .await
                {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(_) => {
                        tracing::warn!("forum outbox will retry; inspect persisted state");
                        break;
                    }
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        }
    });
    let activity = application.activity.clone();
    let statistics_pool = pool.clone();
    let statistics_config = application.options.statistics.clone();
    let (statistics_shutdown, shutdown) = tokio::sync::watch::channel(false);
    let mut statistics_task = tokio::spawn(async move {
        activity
            .run(statistics_pool, statistics_config, shutdown)
            .await
    });
    let metrics_pool = pool.clone();
    let metrics_activity = application.activity.clone();
    let pool_metrics_task = tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(1));
        loop {
            interval.tick().await;
            metrics_activity.record_queue_metrics();
            metrics::gauge!("linjian_database_pool_size").set(metrics_pool.size() as f64);
            metrics::gauge!("linjian_database_pool_limit")
                .set(metrics_pool.options().get_max_connections() as f64);
            metrics::gauge!("linjian_database_pool_idle").set(metrics_pool.num_idle() as f64);
        }
    });
    let rejection_worker = crate::observability::rejections::start();
    let result = axum::serve(
        listener,
        http::app_router(application).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await;
    let _ = statistics_shutdown.send(true);
    pool_metrics_task.abort();
    let _ = pool_metrics_task.await;
    lifecycle_task.abort();
    let _ = lifecycle_task.await;
    onboarding_task.abort();
    let _ = onboarding_task.await;
    school_change_task.abort();
    verification_task.abort();
    let _ = verification_task.await;
    let _ = school_change_task.await;
    match tokio::time::timeout(std::time::Duration::from_secs(10), &mut statistics_task).await {
        Ok(Ok(())) => {}
        Ok(Err(error)) => tracing::warn!(%error, "statistics collector stopped unexpectedly"),
        Err(_) => {
            tracing::warn!("statistics shutdown drain timed out; coverage may be incomplete");
            statistics_task.abort();
            let _ = statistics_task.await;
        }
    }
    outbox_task.abort();
    let _ = outbox_task.await;
    artwork_worker.abort();
    let _ = artwork_worker.await;
    for task in publication_tasks {
        task.abort();
    }
    if let Some(worker) = rejection_worker
        && let Err(error) = worker.shutdown().await
    {
        tracing::error!(%error, "resource rejection summary worker failed");
    }
    result?;
    Ok(())
}

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl-C handler");
    };
    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler")
            .recv()
            .await;
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        () = ctrl_c => {},
        () = terminate => {},
    }
    info!("shutdown requested");
}
