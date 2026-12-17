ALTER TABLE comments ADD UNIQUE (school_id, post_id, id);

ALTER TABLE cases
    ADD COLUMN comment_id uuid,
    ADD COLUMN reason_category text,
    ADD COLUMN comment_evidence jsonb,
    ADD CONSTRAINT cases_comment_target FOREIGN KEY (school_id, post_id, comment_id)
        REFERENCES comments (school_id, post_id, id),
    ADD CONSTRAINT cases_comment_fields CHECK (
        (comment_id IS NULL AND reason_category IS NULL AND comment_evidence IS NULL)
        OR (kind = 'report' AND post_id IS NOT NULL AND comment_id IS NOT NULL
            AND reason_category IS NOT NULL AND reason_category IN ('spam', 'harassment', 'privacy', 'other')
            AND comment_evidence IS NOT NULL AND jsonb_typeof(comment_evidence) = 'object')
    );

CREATE UNIQUE INDEX cases_open_comment_report ON cases (school_id, account_id, comment_id)
    WHERE comment_id IS NOT NULL AND state = 'open' AND deleted_at IS NULL;
CREATE INDEX cases_comment_lookup ON cases (school_id, comment_id, created_at DESC)
    WHERE comment_id IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX comments_deleted_management ON comments (school_id, created_at DESC, id DESC) WHERE deleted;
