ALTER TABLE cases ADD UNIQUE (school_id, id);

CREATE TABLE report_dispositions (
    id uuid PRIMARY KEY,
    school_id uuid NOT NULL,
    case_id uuid NOT NULL,
    actor_id uuid NOT NULL REFERENCES accounts(id),
    request_id uuid NOT NULL,
    command jsonb NOT NULL,
    result jsonb NOT NULL,
    UNIQUE (school_id, case_id),
    FOREIGN KEY (school_id, case_id) REFERENCES cases(school_id, id)
);

CREATE INDEX cases_report_post_queue ON cases (school_id, post_id, created_at, id)
    WHERE kind='report' AND comment_id IS NULL AND deleted_at IS NULL;
