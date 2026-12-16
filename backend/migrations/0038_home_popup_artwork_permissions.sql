ALTER TABLE file_assets
    DROP CONSTRAINT file_assets_artwork_permission_check,
    ADD CONSTRAINT file_assets_artwork_permission_check CHECK (artwork_permission IN (
        'school.profile.update',
        'operation.qrcode.create', 'operation.qrcode.update',
        'operation.banner.create', 'operation.banner.update',
        'operation.home_entry.publish',
        'operation.popup.create', 'operation.popup.update'
    ));
