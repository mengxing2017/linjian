use crate::system::{north::local::SystemService, south::adapter::postgres::PostgresReadiness};
use sqlx::PgPool;
#[derive(Clone, Default)]
pub struct Options {
    pub http_admission: crate::config::http_admission::Mode,
    pub http_queues: crate::config::http_admission::Queues,
    pub admin_captcha: crate::identity::south::adapter::captcha::Engine,
    pub endpoints: crate::config::origins::PublicEndpoints,
    pub insecure_local_auth: bool,
    pub statistics: crate::statistics::config::Config,
    pub files: crate::media::south::adapter::filesystem::Files,
    pub school_changes: crate::school_changes::south::adapter::postgres::Settings,
    pub post_read_cache: crate::community::south::adapter::postgres::PostReadCacheSettings,
}
impl Options {
    pub fn from_env(local: bool) -> Result<Self, String> {
        let files = crate::media::south::adapter::filesystem::Files::open_for_startup(
            crate::media::config::Config::from_env()?,
        )
        .map_err(|error| error.to_string())?;
        Self::from_env_with_files(local, files)
    }
    pub(crate) fn from_env_with_files(
        local: bool,
        files: crate::media::south::adapter::filesystem::Files,
    ) -> Result<Self, String> {
        Ok(Self {
            http_admission: crate::config::http_admission::Mode::from_env()?,
            http_queues: crate::config::http_admission::Queues::from_env()?,
            admin_captcha: Default::default(),
            endpoints: crate::config::origins::PublicEndpoints::from_env(local)?,
            insecure_local_auth: local,
            statistics: crate::statistics::config::Config::from_env()?,
            post_read_cache:
                crate::community::south::adapter::postgres::PostReadCacheSettings::from_env(
                    &files.config.storage.filesystem_root,
                    files.store_id,
                )?,
            school_changes: crate::school_changes::south::adapter::postgres::Settings::from_env(
                &files,
            )
            .map_err(|error| error.to_string())?,
            files,
        })
    }
    pub fn local() -> Self {
        Self::local_with_files(Default::default())
    }
    pub(crate) fn local_with_files(files: crate::media::south::adapter::filesystem::Files) -> Self {
        let school_changes =
            crate::school_changes::south::adapter::postgres::Settings::defaults(&files)
                .expect("test school change storage");
        Self::local_with_storage(files, school_changes)
    }
    pub(crate) fn local_with_storage(
        files: crate::media::south::adapter::filesystem::Files,
        school_changes: crate::school_changes::south::adapter::postgres::Settings,
    ) -> Self {
        Self {
            http_admission: Default::default(),
            http_queues: Default::default(),
            admin_captcha: Default::default(),
            endpoints: crate::config::origins::PublicEndpoints::local_admin(),
            insecure_local_auth: true,
            statistics: Default::default(),
            post_read_cache: Default::default(),
            school_changes,
            files,
        }
    }
}
#[derive(Clone)]
pub struct Application {
    pub content_publication: crate::content_publication::north::local::Service,
    pub source_access: crate::source_access::north::local::Service,
    pub outbox: crate::outbox::north::local::Service,
    pub miniapp_users: crate::miniapp_users::north::local::Service,
    pub direct_messages: crate::direct_messages::north::local::Service<
        crate::direct_messages::south::adapter::postgres::Repository,
    >,
    pub lifecycle: crate::identity::north::local::lifecycle::Service<
        crate::identity::south::adapter::postgres::Repository,
    >,
    pub operations: crate::operations::north::local::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub onboarding: crate::onboarding::north::local::Service,
    pub legal_documents: crate::legal_documents::north::local::Service,
    pub message_advertisements: crate::message_advertisements::north::local::Service,
    pub school_changes: crate::school_changes::north::local::Service,
    pub verifications: crate::verifications::north::local::Service,
    pub statistics: crate::statistics::north::local::Service<
        crate::statistics::south::adapter::postgres::Repository,
    >,
    pub activity: crate::statistics::south::adapter::recorder::Recorder,
    pub system: SystemService<PostgresReadiness>,
    pub pool: PgPool,
    pub options: Options,
    pub identity: crate::identity::north::local::Service<
        crate::identity::south::adapter::postgres::Repository,
        crate::identity::south::adapter::password::Argon2Passwords,
        crate::identity::south::adapter::captcha::Engine,
    >,
    pub audit:
        crate::audit::north::local::Service<crate::audit::south::adapter::postgres::Repository>,
    pub schools: crate::schools::north::local::Service,
    pub site: crate::site::north::local::Service,
    pub registration_settings: crate::miniapp_users::north::local::RegistrationSettingsService,
    pub phone_bindings: crate::miniapp_users::north::local::phone::Service,
    pub community: crate::community::north::local::Service<
        crate::community::south::adapter::postgres::Repository,
    >,
    pub community_avatars: crate::community::north::local::Service<
        crate::community::south::adapter::postgres::AuthorAvatarRepository,
    >,
    pub post_seeds: crate::community::north::local::post_seed::Service<
        crate::community::south::adapter::postgres::post_seed::Repository,
    >,
    pub integrations: crate::integrations::north::local::Service,
    pub media: crate::media::north::local::Service,
}
pub fn build_application(pool: PgPool, options: Options) -> Application {
    let post_read_cache = options.post_read_cache.clone();
    let files = options.files.clone();
    let admin_captcha = options.admin_captcha.clone();
    let activity = crate::statistics::south::adapter::recorder::Recorder::new(
        options.statistics.queue_capacity,
    );
    let activity_sink = crate::statistics::north::local::Activity::new(activity.clone());
    Application {
        content_publication: crate::content_publication::north::local::Service(
            crate::content_publication::south::adapter::postgres::Repository(pool.clone()),
        ),
        source_access: crate::source_access::north::local::Service(pool.clone()),
        outbox: crate::outbox::north::local::Service(pool.clone()),
        miniapp_users: crate::miniapp_users::north::local::Service(
            crate::miniapp_users::south::adapter::postgres::Repository(pool.clone()),
        ),
        direct_messages: crate::direct_messages::north::local::Service(
            crate::direct_messages::south::adapter::postgres::Repository(pool.clone()),
        ),
        operations: crate::operations::north::local::Service(
            crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone()),
        ),
        onboarding: crate::onboarding::north::local::Service::new(
            crate::onboarding::south::adapter::postgres::Repository(pool.clone()),
            activity_sink.clone(),
        ),
        legal_documents: crate::legal_documents::north::local::Service(
            crate::legal_documents::south::adapter::postgres::Repository(pool.clone()),
        ),
        message_advertisements: crate::message_advertisements::north::local::Service(
            crate::message_advertisements::south::adapter::postgres::Repository(pool.clone()),
        ),
        verifications: crate::verifications::north::local::Service(
            crate::verifications::south::adapter::postgres::Repository::new(
                pool.clone(),
                options.files.clone(),
                options.school_changes.policy.as_ref().clone(),
            ),
        ),
        school_changes: crate::school_changes::north::local::Service(
            crate::school_changes::south::adapter::postgres::Repository::new(
                pool.clone(),
                options.school_changes.clone(),
            ),
        ),
        statistics: crate::statistics::north::local::Service::new(
            crate::statistics::south::adapter::postgres::Repository(
                pool.clone(),
                options.statistics.clone(),
            ),
            options.statistics.concurrency,
            activity_sink.clone(),
        ),
        activity,
        system: SystemService::new(PostgresReadiness::new(pool.clone())),
        options,
        lifecycle: crate::identity::north::local::lifecycle::Service(
            crate::identity::south::adapter::postgres::Repository(pool.clone()),
        ),
        identity: crate::identity::north::local::Service::new(
            crate::identity::south::adapter::postgres::Repository(pool.clone()),
            crate::identity::south::adapter::password::Argon2Passwords,
            admin_captcha,
        ),
        audit: crate::audit::north::local::Service::new(
            crate::audit::south::adapter::postgres::Repository(pool.clone()),
        ),
        schools: crate::schools::north::local::Service(
            crate::schools::south::adapter::postgres::Repository(pool.clone()),
        ),
        site: crate::site::north::local::Service(
            crate::site::south::adapter::postgres::Repository(pool.clone(), files.clone()),
        ),
        registration_settings: crate::miniapp_users::north::local::RegistrationSettingsService(
            crate::miniapp_users::south::adapter::postgres::Repository(pool.clone()),
        ),
        phone_bindings: crate::miniapp_users::north::local::phone::Service {
            store: crate::miniapp_users::south::adapter::postgres::Repository(pool.clone()),
            provider: crate::integrations::south::adapter::miniapp_http::Client::from_env(
                pool.clone(),
            )
            .expect("phone HTTP client"),
            cipher: crate::miniapp_users::south::adapter::phone_cipher::PhoneCipher::from_env()
                .ok(),
        },
        community_avatars: crate::community::north::local::Service::new(
            crate::community::south::adapter::postgres::AuthorAvatarRepository(
                pool.clone(),
                files.clone(),
            ),
            activity_sink.clone(),
        ),
        post_seeds: crate::community::north::local::post_seed::Service(
            crate::community::south::adapter::postgres::post_seed::Repository(
                pool.clone(),
                files.clone(),
            ),
        ),
        community: crate::community::north::local::Service::new(
            crate::community::south::adapter::postgres::Repository::with_post_cache(
                pool.clone(),
                post_read_cache,
            ),
            activity_sink,
        ),
        integrations: crate::integrations::north::local::Service::new(pool.clone()),
        media: crate::media::north::local::Service(
            crate::media::south::adapter::postgres::Repository(pool.clone(), files),
        ),
        pool,
    }
}
