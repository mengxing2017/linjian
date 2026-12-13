UPDATE operation_resources
SET image_ref = '{"kind":"builtin","name":"service"}'::jsonb
WHERE kind = 'shortcut';

UPDATE school_shortcut_overrides
SET presentation = presentation - 'image_ref'
WHERE presentation ? 'image_ref';
