CREATE TABLE dm_account_state (
    account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    school_epoch bigint NOT NULL DEFAULT 1 CHECK (school_epoch > 0)
);
INSERT INTO dm_account_state(account_id) SELECT id FROM accounts;
CREATE FUNCTION linjian_dm_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO dm_account_state(account_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.bound_school_id IS DISTINCT FROM OLD.bound_school_id OR NEW.lifecycle_state IS DISTINCT FROM OLD.lifecycle_state THEN
            UPDATE dm_account_state SET school_epoch=school_epoch+1 WHERE account_id=NEW.id;
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER dm_account_epoch AFTER INSERT OR UPDATE OF bound_school_id,lifecycle_state ON accounts FOR EACH ROW EXECUTE FUNCTION linjian_dm_epoch();

CREATE TABLE dm_official_identities (
    id uuid PRIMARY KEY,
    display_name text NOT NULL,
    enabled boolean NOT NULL DEFAULT true
);
INSERT INTO dm_official_identities VALUES('00000000-0000-4000-8000-000000000001','林间管理号',true);
CREATE TABLE dm_official_agents (
    admin_account_id uuid PRIMARY KEY REFERENCES accounts(id),
    can_contact boolean NOT NULL DEFAULT false,
    can_review boolean NOT NULL DEFAULT false
);
CREATE TABLE dm_peer_guards (
    school_id uuid NOT NULL REFERENCES schools(id),
    low_account_id uuid NOT NULL REFERENCES accounts(id),
    high_account_id uuid NOT NULL REFERENCES accounts(id),
    PRIMARY KEY(school_id,low_account_id,high_account_id),
    CHECK (low_account_id < high_account_id)
);
CREATE TABLE dm_conversations (
    id uuid PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('peer','official')),
    school_id uuid REFERENCES schools(id),
    low_account_id uuid NOT NULL REFERENCES accounts(id),
    high_account_id uuid REFERENCES accounts(id),
    low_epoch bigint,
    high_epoch bigint,
    official_identity_id uuid REFERENCES dm_official_identities(id),
    created_by uuid NOT NULL REFERENCES accounts(id),
    contact_reason text,
    internal_basis text,
    last_seq bigint NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((kind='peer' AND school_id IS NOT NULL AND high_account_id IS NOT NULL AND low_account_id < high_account_id AND low_epoch IS NOT NULL AND high_epoch IS NOT NULL AND official_identity_id IS NULL AND contact_reason IS NULL AND internal_basis IS NULL)
        OR (kind='official' AND school_id IS NULL AND high_account_id IS NULL AND low_epoch IS NULL AND high_epoch IS NULL AND official_identity_id IS NOT NULL AND contact_reason IS NOT NULL AND internal_basis IS NOT NULL)),
    UNIQUE(school_id,low_account_id,high_account_id,low_epoch,high_epoch),
    UNIQUE(official_identity_id,low_account_id)
);
CREATE INDEX dm_conversation_recent ON dm_conversations(updated_at DESC,id DESC);
CREATE TABLE dm_participants (
    conversation_id uuid NOT NULL REFERENCES dm_conversations(id) ON DELETE CASCADE,
    principal_id uuid NOT NULL,
    last_read_seq bigint NOT NULL DEFAULT 0 CHECK(last_read_seq >= 0),
    muted boolean NOT NULL DEFAULT false,
    PRIMARY KEY(conversation_id,principal_id)
);
CREATE FUNCTION linjian_dm_participant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS(SELECT 1 FROM dm_conversations c WHERE c.id=NEW.conversation_id
        AND NEW.principal_id IN(c.low_account_id,coalesce(c.high_account_id,c.official_identity_id))
        AND NEW.last_read_seq<=c.last_seq
        AND (NEW.principal_id=c.official_identity_id OR EXISTS(SELECT 1 FROM miniapp_users u JOIN accounts a ON a.id=u.account_id WHERE u.account_id=NEW.principal_id AND a.account_kind='ordinary'))) THEN
        RAISE EXCEPTION 'invalid direct message participant' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER dm_participant_scope BEFORE INSERT OR UPDATE ON dm_participants FOR EACH ROW EXECUTE FUNCTION linjian_dm_participant();
CREATE FUNCTION linjian_dm_participant_count() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE conversation uuid;
BEGIN
    IF TG_TABLE_NAME='dm_conversations' THEN conversation=NEW.id;
    ELSIF TG_OP='DELETE' THEN conversation=OLD.conversation_id;
    ELSE conversation=NEW.conversation_id;
    END IF;
    IF EXISTS(SELECT 1 FROM dm_conversations WHERE id=conversation) AND (SELECT count(*) FROM dm_participants WHERE conversation_id=conversation)<>2 THEN
        RAISE EXCEPTION 'direct message requires exactly two participants' USING ERRCODE='23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER dm_conversation_participant_count AFTER INSERT ON dm_conversations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_dm_participant_count();
CREATE CONSTRAINT TRIGGER dm_exact_participants AFTER INSERT OR UPDATE OR DELETE ON dm_participants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_dm_participant_count();
CREATE TABLE dm_messages (
    id uuid PRIMARY KEY,
    conversation_id uuid NOT NULL REFERENCES dm_conversations(id) ON DELETE CASCADE,
    seq bigint NOT NULL CHECK(seq > 0),
    sender_principal_id uuid NOT NULL,
    operator_account_id uuid REFERENCES accounts(id),
    client_message_id uuid NOT NULL,
    text text,
    text_digest text NOT NULL CHECK(text_digest ~ '^[0-9a-f]{64}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(conversation_id,seq),
    UNIQUE(conversation_id,sender_principal_id,client_message_id),
    FOREIGN KEY(conversation_id,sender_principal_id) REFERENCES dm_participants(conversation_id,principal_id),
    CHECK(text IS NULL OR (char_length(text) BETWEEN 1 AND 1000 AND octet_length(text)<=8192 AND text=btrim(text,E' \t\n\r')))
);
CREATE FUNCTION linjian_dm_sender() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS(SELECT 1 FROM dm_conversations c WHERE c.id=NEW.conversation_id AND NEW.seq<=c.last_seq AND
        ((NEW.sender_principal_id=c.official_identity_id AND NEW.operator_account_id IS NOT NULL AND c.kind='official'
            AND EXISTS(SELECT 1 FROM accounts a JOIN dm_official_agents g ON g.admin_account_id=a.id WHERE a.id=NEW.operator_account_id AND a.platform_admin AND a.active AND a.lifecycle_state='active' AND g.can_contact))
        OR (NEW.sender_principal_id IN(c.low_account_id,c.high_account_id) AND NEW.operator_account_id IS NULL))) THEN
        RAISE EXCEPTION 'invalid direct message sender' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER dm_sender_scope BEFORE INSERT OR UPDATE OF conversation_id,sender_principal_id,operator_account_id ON dm_messages FOR EACH ROW EXECUTE FUNCTION linjian_dm_sender();
CREATE INDEX dm_sender_rate ON dm_messages(sender_principal_id,created_at DESC);
CREATE INDEX dm_operator_rate ON dm_messages(operator_account_id,created_at DESC) WHERE operator_account_id IS NOT NULL;
CREATE TABLE dm_blocks (
    school_id uuid NOT NULL REFERENCES schools(id),
    blocker_id uuid NOT NULL REFERENCES accounts(id),
    blocked_id uuid NOT NULL REFERENCES accounts(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(school_id,blocker_id,blocked_id),
    CHECK(blocker_id<>blocked_id)
);
CREATE INDEX follows_reverse ON follows(school_id,target_id,follower_id);
CREATE TABLE dm_reports (
    id uuid PRIMARY KEY,
    reporter_id uuid NOT NULL REFERENCES accounts(id),
    conversation_id uuid NOT NULL,
    message_id uuid NOT NULL,
    reason text NOT NULL CHECK(char_length(reason) BETWEEN 1 AND 500),
    evidence jsonb NOT NULL,
    status text NOT NULL DEFAULT 'open' CHECK(status IN('open','closed')),
    resolution text,
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    UNIQUE(reporter_id,message_id)
);
CREATE FUNCTION linjian_dm_visible(conversation dm_conversations, viewer uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS(SELECT 1 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=viewer AND a.active AND a.lifecycle_state='active' AND u.status='normal')
    AND EXISTS(SELECT 1 FROM dm_participants p WHERE p.conversation_id=conversation.id AND p.principal_id=viewer)
    AND CASE WHEN conversation.kind='official' THEN conversation.low_account_id=viewer
        ELSE EXISTS(SELECT 1 FROM accounts a JOIN accounts b ON b.id=conversation.high_account_id
            JOIN miniapp_users ua ON ua.account_id=a.id JOIN miniapp_users ub ON ub.account_id=b.id
            JOIN dm_account_state ea ON ea.account_id=a.id JOIN dm_account_state eb ON eb.account_id=b.id
            JOIN schools s ON s.id=conversation.school_id AND s.active
            JOIN school_memberships ma ON ma.account_id=a.id AND ma.school_id=s.id AND ma.role<>'revoked'
            JOIN school_memberships mb ON mb.account_id=b.id AND mb.school_id=s.id AND mb.role<>'revoked'
            WHERE a.id=conversation.low_account_id AND a.lifecycle_state='active' AND b.lifecycle_state='active'
                AND a.bound_school_id=s.id AND b.bound_school_id=s.id AND ea.school_epoch=conversation.low_epoch AND eb.school_epoch=conversation.high_epoch)
        END
$$;
