ALTER TABLE ONLY accounts
    ADD CONSTRAINT accounts_bound_school_id_fkey FOREIGN KEY (bound_school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY audit_events
    ADD CONSTRAINT audit_events_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY operation_metric_events
    ADD CONSTRAINT banner_metric_events_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY operation_metric_events
    ADD CONSTRAINT banner_metric_events_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY blocked_word_imports
    ADD CONSTRAINT blocked_word_imports_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY blocked_word_imports
    ADD CONSTRAINT blocked_word_imports_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY blocked_words
    ADD CONSTRAINT blocked_words_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY cases
    ADD CONSTRAINT cases_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY comment_content_preferences
    ADD CONSTRAINT comment_content_preferences_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY comment_content_preferences
    ADD CONSTRAINT comment_content_preferences_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY comment_notification_deliveries
    ADD CONSTRAINT comment_notification_deliveries_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY comment_notification_deliveries
    ADD CONSTRAINT comment_notification_deliveries_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY comment_reactions
    ADD CONSTRAINT comment_reactions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY comment_reactions
    ADD CONSTRAINT comment_reactions_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY comments
    ADD CONSTRAINT comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY community_profile_preferences
    ADD CONSTRAINT community_profile_preferences_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY community_profile_preferences
    ADD CONSTRAINT community_profile_preferences_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY contact_qr_validations
    ADD CONSTRAINT contact_qr_validations_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES file_assets(id) ON DELETE CASCADE;

ALTER TABLE ONLY customer_config
    ADD CONSTRAINT customer_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY dm_account_state
    ADD CONSTRAINT dm_account_state_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY dm_blocks
    ADD CONSTRAINT dm_blocks_blocked_id_fkey FOREIGN KEY (blocked_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_blocks
    ADD CONSTRAINT dm_blocks_blocker_id_fkey FOREIGN KEY (blocker_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_blocks
    ADD CONSTRAINT dm_blocks_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_high_account_id_fkey FOREIGN KEY (high_account_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_low_account_id_fkey FOREIGN KEY (low_account_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_conversations
    ADD CONSTRAINT dm_conversations_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY dm_messages
    ADD CONSTRAINT dm_messages_operator_account_id_fkey FOREIGN KEY (operator_account_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_moderators
    ADD CONSTRAINT dm_moderators_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY dm_official_agents
    ADD CONSTRAINT dm_official_agents_admin_account_id_fkey FOREIGN KEY (admin_account_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_peer_guards
    ADD CONSTRAINT dm_peer_guards_high_account_id_fkey FOREIGN KEY (high_account_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_peer_guards
    ADD CONSTRAINT dm_peer_guards_low_account_id_fkey FOREIGN KEY (low_account_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_peer_guards
    ADD CONSTRAINT dm_peer_guards_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY dm_reports
    ADD CONSTRAINT dm_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES accounts(id);

ALTER TABLE ONLY dm_settings
    ADD CONSTRAINT dm_settings_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES accounts(id);

ALTER TABLE ONLY file_asset_leases
    ADD CONSTRAINT file_asset_leases_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY file_assets
    ADD CONSTRAINT file_assets_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY file_assets
    ADD CONSTRAINT file_assets_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY follows
    ADD CONSTRAINT follows_follower_id_fkey FOREIGN KEY (follower_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY follows
    ADD CONSTRAINT follows_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY follows
    ADD CONSTRAINT follows_target_id_fkey FOREIGN KEY (target_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY forum_outbox
    ADD CONSTRAINT forum_outbox_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) DEFERRABLE;

ALTER TABLE ONLY forum_outbox
    ADD CONSTRAINT forum_outbox_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id);

ALTER TABLE ONLY forum_post_recommendations
    ADD CONSTRAINT forum_post_recommendations_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY forum_publication_snapshots
    ADD CONSTRAINT forum_publication_snapshots_author_id_fkey FOREIGN KEY (author_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY forum_publication_snapshots
    ADD CONSTRAINT forum_publication_snapshots_moderation_event_id_fkey FOREIGN KEY (moderation_event_id) REFERENCES moderation_events(id) DEFERRABLE;

ALTER TABLE ONLY forum_publication_snapshots
    ADD CONSTRAINT forum_publication_snapshots_moderator_id_fkey FOREIGN KEY (moderator_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY forum_publication_snapshots
    ADD CONSTRAINT forum_publication_snapshots_school_id_post_id_fkey FOREIGN KEY (school_id, post_id) REFERENCES posts(school_id, id) DEFERRABLE;

ALTER TABLE ONLY forum_source_terminations
    ADD CONSTRAINT forum_source_terminations_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY forum_source_versions
    ADD CONSTRAINT forum_source_versions_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) DEFERRABLE;

ALTER TABLE ONLY forum_source_versions
    ADD CONSTRAINT forum_source_versions_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY home_menu_imports
    ADD CONSTRAINT home_menu_imports_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY home_menu_imports
    ADD CONSTRAINT home_menu_imports_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY home_menu_settings
    ADD CONSTRAINT home_menu_settings_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY home_menu_tags
    ADD CONSTRAINT home_menu_tags_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY legal_document_revisions
    ADD CONSTRAINT legal_document_revisions_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY legal_documents
    ADD CONSTRAINT legal_documents_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY media_assets
    ADD CONSTRAINT media_assets_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY media_assets
    ADD CONSTRAINT media_assets_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY miniapp_avatar_assets
    ADD CONSTRAINT miniapp_avatar_assets_id_fkey FOREIGN KEY (id) REFERENCES file_assets(id) DEFERRABLE;

ALTER TABLE ONLY miniapp_avatar_assets
    ADD CONSTRAINT miniapp_avatar_assets_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY miniapp_legal_acceptances
    ADD CONSTRAINT miniapp_legal_acceptances_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY miniapp_legal_acceptances
    ADD CONSTRAINT miniapp_legal_acceptances_kind_revision_fkey FOREIGN KEY (kind, revision) REFERENCES legal_document_revisions(kind, revision);

ALTER TABLE ONLY miniapp_onboarding
    ADD CONSTRAINT miniapp_onboarding_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY miniapp_onboarding_attempts
    ADD CONSTRAINT miniapp_onboarding_attempts_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY miniapp_onboarding_attempts
    ADD CONSTRAINT miniapp_onboarding_attempts_completion_school_fkey FOREIGN KEY (completion_school) REFERENCES schools(id);

ALTER TABLE ONLY miniapp_onboarding_avatar_uploads
    ADD CONSTRAINT miniapp_onboarding_avatar_uploads_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY miniapp_onboarding_avatar_uploads
    ADD CONSTRAINT miniapp_onboarding_avatar_uploads_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES file_assets(id) ON DELETE SET NULL;

ALTER TABLE ONLY miniapp_registration_settings
    ADD CONSTRAINT miniapp_registration_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id) ON DELETE SET NULL;

ALTER TABLE ONLY miniapp_school_change_events
    ADD CONSTRAINT miniapp_school_change_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY miniapp_school_change_requests
    ADD CONSTRAINT miniapp_school_change_requests_from_school_id_fkey FOREIGN KEY (from_school_id) REFERENCES schools(id);

ALTER TABLE ONLY miniapp_school_change_requests
    ADD CONSTRAINT miniapp_school_change_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES accounts(id);

ALTER TABLE ONLY miniapp_school_change_requests
    ADD CONSTRAINT miniapp_school_change_requests_to_school_id_fkey FOREIGN KEY (to_school_id) REFERENCES schools(id);

ALTER TABLE ONLY miniapp_session_families
    ADD CONSTRAINT miniapp_session_families_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY miniapp_users
    ADD CONSTRAINT miniapp_users_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY miniapp_users
    ADD CONSTRAINT miniapp_users_status_changed_by_fkey FOREIGN KEY (status_changed_by) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY moderation_events
    ADD CONSTRAINT moderation_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY moderation_events
    ADD CONSTRAINT moderation_events_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY notifications
    ADD CONSTRAINT notifications_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY notifications
    ADD CONSTRAINT notifications_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY operation_daily_metrics
    ADD CONSTRAINT operation_daily_metrics_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY operation_home_entry_configs
    ADD CONSTRAINT operation_home_entry_configs_edited_by_fkey FOREIGN KEY (edited_by) REFERENCES accounts(id);

ALTER TABLE ONLY operation_home_entry_configs
    ADD CONSTRAINT operation_home_entry_configs_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY operation_home_popup_events
    ADD CONSTRAINT operation_home_popup_events_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY operation_report_snapshots
    ADD CONSTRAINT operation_report_snapshots_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY operation_report_snapshots
    ADD CONSTRAINT operation_report_snapshots_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY operation_resource_publications
    ADD CONSTRAINT operation_resource_publications_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY operation_resource_publications
    ADD CONSTRAINT operation_resource_publications_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT operation_resources_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY operation_entry_versions
    ADD CONSTRAINT operation_target_versions_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES accounts(id);

ALTER TABLE ONLY operational_media
    ADD CONSTRAINT operational_media_id_fkey FOREIGN KEY (id) REFERENCES file_assets(id) DEFERRABLE;

ALTER TABLE ONLY operational_media
    ADD CONSTRAINT operational_media_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY operational_media
    ADD CONSTRAINT operational_media_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY post_content_preferences
    ADD CONSTRAINT post_content_preferences_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY post_content_preferences
    ADD CONSTRAINT post_content_preferences_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY post_images
    ADD CONSTRAINT post_images_school_id_asset_id_purpose_fkey FOREIGN KEY (school_id, asset_id, purpose) REFERENCES file_assets(school_id, id, purpose) DEFERRABLE;

ALTER TABLE ONLY post_import_jobs
    ADD CONSTRAINT post_import_jobs_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY post_import_jobs
    ADD CONSTRAINT post_import_jobs_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY post_order_versions
    ADD CONSTRAINT post_order_versions_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY post_reactions
    ADD CONSTRAINT post_reactions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY post_read_versions
    ADD CONSTRAINT post_read_versions_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE;

ALTER TABLE ONLY post_seed_batches
    ADD CONSTRAINT post_seed_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id);

ALTER TABLE ONLY post_seed_batches
    ADD CONSTRAINT post_seed_batches_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES accounts(id);

ALTER TABLE ONLY post_seed_batches
    ADD CONSTRAINT post_seed_batches_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY post_seed_items
    ADD CONSTRAINT post_seed_items_author_id_fkey FOREIGN KEY (author_id) REFERENCES accounts(id);

ALTER TABLE ONLY posts
    ADD CONSTRAINT posts_author_id_fkey FOREIGN KEY (author_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY posts
    ADD CONSTRAINT posts_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY posts
    ADD CONSTRAINT posts_school_id_id_approved_snapshot_id_fkey FOREIGN KEY (school_id, id, approved_snapshot_id) REFERENCES forum_publication_snapshots(school_id, post_id, id) DEFERRABLE;

ALTER TABLE ONLY product_previews
    ADD CONSTRAINT product_previews_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY product_previews
    ADD CONSTRAINT product_previews_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY publication_snapshot_images
    ADD CONSTRAINT publication_snapshot_images_school_id_asset_id_purpose_fkey FOREIGN KEY (school_id, asset_id, purpose) REFERENCES file_assets(school_id, id, purpose) DEFERRABLE;

ALTER TABLE ONLY report_dispositions
    ADD CONSTRAINT report_dispositions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY school_hot_rankings
    ADD CONSTRAINT school_hot_rankings_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE;

ALTER TABLE ONLY school_hot_recommendations
    ADD CONSTRAINT school_hot_recommendations_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) ON DELETE CASCADE;

ALTER TABLE ONLY school_member_authorizations
    ADD CONSTRAINT school_member_authorizations_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY school_member_authorizations
    ADD CONSTRAINT school_member_authorizations_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY school_member_permission_overrides
    ADD CONSTRAINT school_member_permission_overrides_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY school_memberships
    ADD CONSTRAINT school_memberships_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY school_message_advertisement_decisions
    ADD CONSTRAINT school_message_advertisement_decisions_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_message_advertisement_revisions
    ADD CONSTRAINT school_message_advertisement_revisions_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_message_advertisement_revisions
    ADD CONSTRAINT school_message_advertisement_revisions_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_message_advertisements
    ADD CONSTRAINT school_message_advertisements_created_by_fkey FOREIGN KEY (created_by) REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_message_advertisements
    ADD CONSTRAINT school_message_advertisements_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES accounts(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_message_advertisements
    ADD CONSTRAINT school_message_advertisements_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE ONLY school_source_binding_versions
    ADD CONSTRAINT school_source_binding_versions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY school_source_binding_versions
    ADD CONSTRAINT school_source_binding_versions_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY school_source_bindings
    ADD CONSTRAINT school_source_bindings_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY schools
    ADD CONSTRAINT schools_id_header_bg_asset_id_fkey FOREIGN KEY (id, header_bg_asset_id) REFERENCES operational_media(school_id, id) DEFERRABLE;

ALTER TABLE ONLY schools
    ADD CONSTRAINT schools_id_logo_asset_id_fkey FOREIGN KEY (id, logo_asset_id) REFERENCES operational_media(school_id, id) DEFERRABLE;

ALTER TABLE ONLY sessions
    ADD CONSTRAINT sessions_family_account FOREIGN KEY (family_id, account_id) REFERENCES miniapp_session_families(id, account_id);

ALTER TABLE ONLY site_settings
    ADD CONSTRAINT site_settings_logo_asset_id_fkey FOREIGN KEY (logo_asset_id) REFERENCES operational_media(id);

ALTER TABLE ONLY site_settings
    ADD CONSTRAINT site_settings_miniapp_login_background_asset_id_fkey FOREIGN KEY (miniapp_login_background_asset_id) REFERENCES operational_media(id);

ALTER TABLE ONLY site_settings
    ADD CONSTRAINT site_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES accounts(id);

ALTER TABLE ONLY source_imported_posts
    ADD CONSTRAINT source_imported_posts_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) DEFERRABLE;

ALTER TABLE ONLY statistics_activity_events
    ADD CONSTRAINT statistics_activity_events_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY statistics_activity_events
    ADD CONSTRAINT statistics_activity_events_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) DEFERRABLE;

ALTER TABLE ONLY statistics_activity_events
    ADD CONSTRAINT statistics_activity_events_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY statistics_registrations
    ADD CONSTRAINT statistics_registrations_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY statistics_registrations
    ADD CONSTRAINT statistics_registrations_registration_school_id_fkey FOREIGN KEY (registration_school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY statistics_snapshots
    ADD CONSTRAINT statistics_snapshots_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY statistics_snapshots
    ADD CONSTRAINT statistics_snapshots_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY verification_applications
    ADD CONSTRAINT verification_applications_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY verification_applications
    ADD CONSTRAINT verification_applications_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES accounts(id);

ALTER TABLE ONLY verification_applications
    ADD CONSTRAINT verification_applications_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY verification_audit
    ADD CONSTRAINT verification_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id);

ALTER TABLE ONLY verification_materials
    ADD CONSTRAINT verification_materials_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY verification_materials
    ADD CONSTRAINT verification_materials_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY verification_qualifications
    ADD CONSTRAINT verification_qualifications_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY verification_qualifications
    ADD CONSTRAINT verification_qualifications_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);

ALTER TABLE ONLY verification_student_numbers
    ADD CONSTRAINT verification_student_numbers_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id);

ALTER TABLE ONLY verification_student_numbers
    ADD CONSTRAINT verification_student_numbers_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id);
