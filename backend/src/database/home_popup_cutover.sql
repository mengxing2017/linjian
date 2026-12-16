UPDATE operation_resources AS resource SET
    kind='home_popup', popup_style='qrcode', popup_publication=1,
    popup_needs_repair=(char_length(btrim(resource.title)) NOT BETWEEN 1 AND 100
        OR char_length(resource.content)>255 OR NOT EXISTS (
            SELECT 1 FROM operational_media AS media JOIN file_assets AS asset ON asset.id=media.id
            WHERE media.id::text=resource.image_ref->>'id'
            AND media.school_id IS NOT DISTINCT FROM resource.school_id AND asset.state='ready'
        ))
WHERE resource.kind='qrcode';
