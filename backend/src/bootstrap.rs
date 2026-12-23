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
    pub content_publication: crate::content_publication::north::local::retry::Service<
        crate::content_publication::south::adapter::postgres::Repository,
    >,
    pub source_connections: crate::source_access::north::local::connections::Service<
        crate::source_access::south::adapter::postgres::Repository,
        crate::source_access::south::adapter::http::HttpVerifier,
    >,
    pub source_school_bindings: crate::source_access::north::local::school_bindings::Service<
        crate::source_access::south::adapter::postgres::Repository,
        crate::source_access::south::adapter::http::HttpVerifier,
    >,
    pub outbox: crate::outbox::north::local::admin::Service<
        crate::outbox::south::adapter::postgres::Repository,
    >,
    pub miniapp_profiles: crate::miniapp_users::north::local::profiles::Service<
        crate::miniapp_users::south::adapter::postgres::Repository,
    >,
    pub miniapp_users: crate::miniapp_users::north::local::management::Service<
        crate::miniapp_users::south::adapter::postgres::Repository,
    >,
    pub miniapp_avatars: crate::miniapp_users::north::local::avatars::Service<
        crate::miniapp_users::south::adapter::postgres::Repository,
    >,
    pub dm_conversations: crate::direct_messages::north::local::conversations::Service<
        crate::direct_messages::south::adapter::postgres::Repository,
    >,
    pub dm_relationships: crate::direct_messages::north::local::relationships::Service<
        crate::direct_messages::south::adapter::postgres::Repository,
    >,
    pub dm_reports: crate::direct_messages::north::local::reports::Service<
        crate::direct_messages::south::adapter::postgres::Repository,
    >,
    pub dm_settings: crate::direct_messages::north::local::settings::Service<
        crate::direct_messages::south::adapter::postgres::Repository,
    >,
    pub dm_moderator_access: crate::direct_messages::north::local::moderator_access::Service<
        crate::direct_messages::south::adapter::postgres::Repository,
    >,
    pub dm_retention: crate::direct_messages::north::local::retention::Service<
        crate::direct_messages::south::adapter::postgres::Repository,
    >,
    pub lifecycle: crate::identity::north::local::lifecycle::Service<
        crate::identity::south::adapter::postgres::Repository,
    >,
    pub operation_home_entries: crate::operations::north::local::home_entries::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub operation_home_popups: crate::operations::north::local::home_popups::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub operation_services: crate::operations::north::local::services::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub operation_resources: crate::operations::north::local::resources::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub operation_customer_contact: crate::operations::north::local::customer_contact::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub operation_feedback: crate::operations::north::local::feedback::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub operation_display: crate::operations::north::local::display::Service<
        crate::operations::south::adapter::postgres::Repository,
    >,
    pub onboarding: crate::onboarding::north::local::Service,
    pub legal_documents: crate::legal_documents::north::local::Service,
    pub message_advertisements: crate::message_advertisements::north::local::Service,
    pub school_changes: crate::school_changes::north::local::Service,
    pub verification_applications: crate::verifications::north::local::applications::Service<
        crate::verifications::south::adapter::postgres::Repository,
    >,
    pub verification_qualifications: crate::verifications::north::local::qualifications::Service<
        crate::verifications::south::adapter::postgres::Repository,
    >,
    pub verification_maintenance: crate::verifications::north::local::maintenance::Service<
        crate::verifications::south::adapter::postgres::Repository,
    >,
    pub verification_overview: crate::verifications::north::local::overview::Service<
        crate::verifications::south::adapter::postgres::Repository,
        crate::verifications::south::adapter::postgres::Repository,
    >,
    pub statistics_activity: crate::statistics::north::local::activity::Service<
        crate::statistics::south::adapter::postgres::Repository,
    >,
    pub statistics_reports: crate::statistics::north::local::reports::Service<
        crate::statistics::south::adapter::postgres::Repository,
    >,
    pub activity: crate::statistics::south::adapter::recorder::Recorder,
    pub system: SystemService<PostgresReadiness>,
    pub pool: PgPool,
    pub options: Options,
    pub managed_accounts: crate::identity::north::local::managed_accounts::Service<
        crate::identity::south::adapter::postgres::Repository,
        crate::identity::south::adapter::password::Argon2Passwords,
    >,
    pub browser_sessions: crate::identity::north::local::browser_sessions::Service<
        crate::identity::south::adapter::postgres::Repository,
        crate::identity::south::adapter::password::Argon2Passwords,
        crate::identity::south::adapter::captcha::Engine,
    >,
    pub miniapp_sessions: crate::identity::north::local::miniapp_sessions::Service<
        crate::identity::south::adapter::postgres::Repository,
    >,
    pub request_auth: crate::identity::north::local::request_auth::Service<
        crate::identity::south::adapter::postgres::Repository,
    >,
    pub audit:
        crate::audit::north::local::Service<crate::audit::south::adapter::postgres::Repository>,
    pub schools: crate::schools::north::local::profiles::Service<
        crate::schools::south::adapter::postgres::Repository,
    >,
    pub school_permissions: crate::schools::north::local::permissions::Service<
        crate::schools::south::adapter::postgres::Repository,
    >,
    pub school_recommendations: crate::schools::north::local::school_recommendations::Service<
        crate::schools::south::adapter::postgres::Repository,
    >,
    pub school_member_binding: crate::schools::north::local::member_binding::Service<
        crate::schools::south::adapter::postgres::Repository,
    >,
    pub site: crate::site::north::local::Service,
    pub registration_settings:
        crate::miniapp_users::north::local::registration_settings::RegistrationSettingsService<
            crate::miniapp_users::south::adapter::postgres::Repository,
        >,
    pub phone_bindings: crate::miniapp_users::north::local::phone::Service,
    pub community: crate::community::north::local::Services<
        crate::community::south::adapter::postgres::Repository,
    >,
    pub community_avatars: crate::community::north::local::author_avatars::Service<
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
    let password_work = crate::identity::north::local::passwords::Work::new(
        crate::identity::south::adapter::password::Argon2Passwords,
    );
    let activity = crate::statistics::south::adapter::recorder::Recorder::new(
        options.statistics.queue_capacity,
    );
    let activity_sink = crate::statistics::north::local::Activity::new(activity.clone());
    let verification_store = crate::verifications::south::adapter::postgres::Repository::new(
        pool.clone(),
        options.files.clone(),
        options.school_changes.policy.as_ref().clone(),
    );
    let verification_applications =
        crate::verifications::north::local::applications::Service::new(verification_store.clone());
    let verification_qualifications =
        crate::verifications::north::local::qualifications::Service::new(
            verification_store.clone(),
        );
    Application {
        content_publication: crate::content_publication::north::local::retry::Service::new(
            crate::content_publication::south::adapter::postgres::Repository(pool.clone()),
        ),
        source_connections: crate::source_access::north::local::connections::Service::new(crate::source_access::south::adapter::postgres::Repository(pool.clone()), crate::source_access::south::adapter::http::HttpVerifier, crate::source_access::configuration::ConnectionConfig::from_env),
        source_school_bindings: crate::source_access::north::local::school_bindings::Service::new(crate::source_access::south::adapter::postgres::Repository(pool.clone()), crate::source_access::south::adapter::http::HttpVerifier, crate::source_access::configuration::ConnectionConfig::from_env),
        outbox: crate::outbox::north::local::admin::Service::new(crate::outbox::south::adapter::postgres::Repository(pool.clone())),
        miniapp_profiles: crate::miniapp_users::north::local::profiles::Service::new(crate::miniapp_users::south::adapter::postgres::Repository(pool.clone())),
        miniapp_users: crate::miniapp_users::north::local::management::Service::new(crate::miniapp_users::south::adapter::postgres::Repository(pool.clone())),
        miniapp_avatars: crate::miniapp_users::north::local::avatars::Service::new(crate::miniapp_users::south::adapter::postgres::Repository(pool.clone()), files.clone()),
        dm_conversations: crate::direct_messages::north::local::conversations::Service::new(crate::direct_messages::south::adapter::postgres::Repository(pool.clone())),
        dm_relationships: crate::direct_messages::north::local::relationships::Service::new(crate::direct_messages::south::adapter::postgres::Repository(pool.clone())),
        dm_reports: crate::direct_messages::north::local::reports::Service::new(crate::direct_messages::south::adapter::postgres::Repository(pool.clone())),
        dm_settings: crate::direct_messages::north::local::settings::Service::new(crate::direct_messages::south::adapter::postgres::Repository(pool.clone())),
        dm_moderator_access: crate::direct_messages::north::local::moderator_access::Service::new(crate::direct_messages::south::adapter::postgres::Repository(pool.clone())),
        dm_retention: crate::direct_messages::north::local::retention::Service::new(crate::direct_messages::south::adapter::postgres::Repository(pool.clone())),
        operation_home_entries: crate::operations::north::local::home_entries::Service::new(crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone())),
        operation_home_popups: crate::operations::north::local::home_popups::Service::new(crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone())),
        operation_services: crate::operations::north::local::services::Service::new(crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone())),
        operation_resources: crate::operations::north::local::resources::Service::new(crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone())),
        operation_customer_contact: crate::operations::north::local::customer_contact::Service::new(crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone())),
        operation_feedback: crate::operations::north::local::feedback::Service::new(crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone())),
        operation_display: crate::operations::north::local::display::Service::new(crate::operations::south::adapter::postgres::Repository(pool.clone(), files.clone())),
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
        verification_overview: crate::verifications::north::local::overview::Service::new(verification_applications.clone(), verification_qualifications.clone()),
        verification_applications,
        verification_qualifications,
        verification_maintenance: crate::verifications::north::local::maintenance::Service::new(verification_store),
        school_changes: crate::school_changes::north::local::Service(
            crate::school_changes::south::adapter::postgres::Repository::new(
                pool.clone(),
                options.school_changes.clone(),
            ),
        ),
        statistics_activity: crate::statistics::north::local::activity::Service::new(crate::statistics::south::adapter::postgres::Repository(pool.clone(), options.statistics.clone()), activity_sink.clone()),
        statistics_reports: crate::statistics::north::local::reports::Service::new(crate::statistics::south::adapter::postgres::Repository(pool.clone(), options.statistics.clone()), options.statistics.concurrency),
        activity,
        system: SystemService::new(PostgresReadiness::new(pool.clone())),
        options,
        lifecycle: crate::identity::north::local::lifecycle::Service::new(
            crate::identity::south::adapter::postgres::Repository(pool.clone()),
        ),
        managed_accounts: crate::identity::north::local::managed_accounts::Service::new(
            crate::identity::south::adapter::postgres::Repository(pool.clone()),
            password_work.clone(),
        ),
        browser_sessions: crate::identity::north::local::browser_sessions::Service::new(
            crate::identity::south::adapter::postgres::Repository(pool.clone()),
            password_work,
            admin_captcha,
        ),
        miniapp_sessions: crate::identity::north::local::miniapp_sessions::Service::new(crate::identity::south::adapter::postgres::Repository(pool.clone())),
        request_auth: crate::identity::north::local::request_auth::Service::new(crate::identity::south::adapter::postgres::Repository(pool.clone())),
        audit: crate::audit::north::local::Service::new(
            crate::audit::south::adapter::postgres::Repository(pool.clone()),
        ),
        schools: crate::schools::north::local::profiles::Service::new(crate::schools::south::adapter::postgres::Repository(pool.clone())),
        school_permissions: crate::schools::north::local::permissions::Service::new(crate::schools::south::adapter::postgres::Repository(pool.clone())),
        school_recommendations: crate::schools::north::local::school_recommendations::Service::new(crate::schools::south::adapter::postgres::Repository(pool.clone())),
        school_member_binding: crate::schools::north::local::member_binding::Service::new(crate::schools::south::adapter::postgres::Repository(pool.clone())),
        site: crate::site::north::local::Service(
            crate::site::south::adapter::postgres::Repository(pool.clone(), files.clone()),
        ),
        registration_settings: crate::miniapp_users::north::local::registration_settings::RegistrationSettingsService::new(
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
        community_avatars: crate::community::north::local::author_avatars::Service::new(
            crate::community::south::adapter::postgres::AuthorAvatarRepository(
                pool.clone(),
                files.clone(),
            ),
        ),
        post_seeds: crate::community::north::local::post_seed::Service::new(
            crate::community::south::adapter::postgres::post_seed::Repository(
                pool.clone(),
                files.clone(),
            ),
        ),
        community: crate::community::north::local::Services::new(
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
