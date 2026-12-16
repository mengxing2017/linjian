CREATE TABLE verification_applications (
    id uuid PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES schools(id),
    account_id uuid NOT NULL REFERENCES accounts(id),
    kind text NOT NULL CHECK (kind IN ('student','merchant')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','withdrawn')),
    revision bigint NOT NULL DEFAULT 1,
    submitted_at timestamptz NOT NULL,
    deadline timestamptz NOT NULL,
    closed_at timestamptz,
    reason text,
    decided_by uuid REFERENCES accounts(id),
    business jsonb,
    number_cipher bytea,
    number_digest bytea,
    submission_digest bytea
);
CREATE UNIQUE INDEX verification_one_pending ON verification_applications(school_id, account_id, kind) WHERE status='pending';
CREATE INDEX verification_deadlines ON verification_applications(deadline) WHERE status='pending';
CREATE INDEX verification_history ON verification_applications(account_id, school_id, submitted_at DESC);

ALTER TABLE notifications DROP CONSTRAINT notifications_scope_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_scope_check CHECK (
    (scope='school' AND school_id IS NOT NULL AND payload IS NULL)
    OR (scope='account' AND school_id IS NULL AND kind IN ('school_change_result','verification_result')
        AND object_id IS NOT NULL AND payload IS NOT NULL AND jsonb_typeof(payload)='object')
);

CREATE FUNCTION linjian_notify_verification_result() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO notifications(id,account_id,scope,kind,object_id,created_at,payload)
    VALUES(gen_random_uuid(),NEW.account_id,'account','verification_result',NEW.id,NEW.closed_at,
        jsonb_build_object('version',1,'request_id',NEW.id,'status',NEW.status,
            'verification_kind',NEW.kind,'closed_at',NEW.closed_at));
    RETURN NEW;
END;
$$;

CREATE TRIGGER linjian_notify_verification_result AFTER UPDATE OF status ON verification_applications
    FOR EACH ROW WHEN (OLD.status='pending' AND NEW.status IN ('approved','rejected'))
    EXECUTE FUNCTION linjian_notify_verification_result();

CREATE TABLE verification_qualifications (
    id uuid PRIMARY KEY REFERENCES verification_applications(id),
    school_id uuid NOT NULL REFERENCES schools(id),
    account_id uuid NOT NULL REFERENCES accounts(id),
    kind text NOT NULL CHECK (kind IN ('student','merchant')),
    approved_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    UNIQUE (school_id, account_id, kind)
);

CREATE TABLE verification_student_numbers (
    school_id uuid NOT NULL REFERENCES schools(id),
    digest bytea NOT NULL,
    account_id uuid NOT NULL REFERENCES accounts(id),
    application_id uuid NOT NULL REFERENCES verification_applications(id),
    ciphertext bytea NOT NULL,
    PRIMARY KEY (school_id,digest),
    UNIQUE (school_id,account_id)
);

CREATE TABLE verification_materials (
    id uuid PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES schools(id),
    account_id uuid NOT NULL REFERENCES accounts(id),
    application_id uuid REFERENCES verification_applications(id),
    purpose text NOT NULL CHECK (purpose IN ('student','license','portrait','emblem')),
    store_id uuid NOT NULL,
    size_bytes bigint NOT NULL,
    hash text NOT NULL,
    ready boolean NOT NULL DEFAULT false,
    delete_at timestamptz NOT NULL
);
CREATE INDEX verification_material_cleanup ON verification_materials(delete_at);
CREATE INDEX verification_material_application ON verification_materials(application_id);
CREATE INDEX verification_material_owner ON verification_materials(account_id) WHERE application_id IS NULL;

CREATE VIEW verification_application_documents AS
SELECT v.id, v.account_id, v.school_id, v.kind, v.submitted_at, effective.status,
    jsonb_build_object('id',v.id,'school_id',v.school_id,'school_name',s.name,
        'account_id',v.account_id,'applicant',coalesce(u.nickname,a.display_name),'kind',v.kind,
        'status',effective.status,'revision',v.revision,'submitted_at',v.submitted_at,'deadline',v.deadline,
        'reason',CASE WHEN effective.timed_out THEN '审核超时' ELSE v.reason END,
        'business',v.business,'qualification_id',q.id,'expires_at',q.expires_at,
        'materials',CASE WHEN effective.status='pending' THEN coalesce((SELECT jsonb_agg(
            jsonb_build_object('id',m.id,'purpose',m.purpose) ORDER BY m.id)
            FROM verification_materials m WHERE m.application_id=v.id AND m.ready),'[]') ELSE '[]' END) AS document
FROM verification_applications v JOIN accounts a ON a.id=v.account_id JOIN schools s ON s.id=v.school_id
LEFT JOIN miniapp_users u ON u.account_id=v.account_id
LEFT JOIN verification_qualifications q ON q.id=v.id
CROSS JOIN LATERAL (SELECT v.status='pending' AND v.deadline<=statement_timestamp() AS timed_out,
    CASE WHEN v.status='pending' AND v.deadline<=statement_timestamp() THEN 'rejected' ELSE v.status END AS status) effective;

CREATE TABLE verification_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    application_id uuid NOT NULL REFERENCES verification_applications(id),
    actor_id uuid NOT NULL REFERENCES accounts(id),
    action text NOT NULL,
    reason text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION linjian_clear_account_verifications() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.bound_school_id IS DISTINCT FROM NEW.bound_school_id
       OR (OLD.lifecycle_state <> 'cancelled' AND NEW.lifecycle_state = 'cancelled') THEN
        UPDATE verification_applications SET status='withdrawn', revision=revision+1,
            closed_at=statement_timestamp(), reason='账号或学校归属已变更', submission_digest=NULL
            WHERE account_id=NEW.id AND status='pending';
        UPDATE verification_materials SET delete_at=statement_timestamp()+interval '72 hours'
            WHERE application_id IN (SELECT id FROM verification_applications
                WHERE account_id=NEW.id AND status='withdrawn' AND closed_at=statement_timestamp());
        DELETE FROM verification_student_numbers WHERE account_id=NEW.id;
        DELETE FROM verification_qualifications WHERE account_id=NEW.id;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER linjian_clear_account_verifications
    AFTER UPDATE OF bound_school_id, lifecycle_state ON accounts
    FOR EACH ROW EXECUTE FUNCTION linjian_clear_account_verifications();

CREATE FUNCTION linjian_verification_badges(author uuid, school uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT coalesce(jsonb_agg(q.kind ORDER BY q.kind DESC), '[]'::jsonb)
    FROM verification_qualifications q JOIN accounts a ON a.id=q.account_id
    JOIN miniapp_users u ON u.account_id=a.id
    WHERE q.account_id=author AND q.school_id=school AND a.bound_school_id=school
        AND q.expires_at>statement_timestamp() AND a.active AND a.lifecycle_state='active'
        AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal';
$$;

ALTER FUNCTION linjian_author_avatar(uuid,uuid,text,uuid) RENAME TO linjian_author_avatar_fields;
CREATE FUNCTION linjian_author_avatar(author uuid, school uuid, kind text, target uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT linjian_author_avatar_fields(author,school,kind,target) ||
        CASE WHEN badges='[]'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('verification_badges',badges) END
    FROM (SELECT linjian_verification_badges(author,school) AS badges) fields;
$$;

CREATE OR REPLACE FUNCTION linjian_hidden_post(item posts) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',item.id,'school_id',item.school_id,'state','personally_hidden',
  'target_type','post','target_id',item.id,'author_id',item.author_id,
  'author_name',coalesce(u.nickname,a.display_name))
  ||linjian_author_avatar_fields(item.author_id,item.school_id,'posts',item.id)
 FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id
 WHERE a.id=item.author_id AND a.lifecycle_state='active';
$$;

CREATE OR REPLACE FUNCTION linjian_comment_list_document(item comments, viewer uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN linjian_comment_disliked(item.school_id,item.id,viewer) THEN
 jsonb_build_object('id',item.id,'school_id',item.school_id,'post_id',item.post_id,
  'parent_id',item.parent_id,'root_id',item.root_id,'state','personally_hidden',
  'target_type','comment','target_id',item.id,'author_id',item.author_id,
  'author_name',(SELECT coalesce(u.nickname,a.display_name) FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=item.author_id))
 ||linjian_author_avatar_fields(item.author_id,item.school_id,'comments',item.id)
 ELSE linjian_comment_document(item,viewer) END;
$$;
