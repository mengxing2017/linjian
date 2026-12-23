SET LOCAL check_function_bodies = off;

CREATE FUNCTION forum_post_order_metadata() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.visibility='deleted' THEN NEW.is_top:=false; END IF;
 IF TG_OP='UPDATE' AND NEW.is_top IS DISTINCT FROM OLD.is_top THEN NEW.sort_order:=0; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION forum_post_order_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF (TG_OP='INSERT' AND NEW.visibility<>'deleted') OR (TG_OP='UPDATE' AND
  ((NEW.visibility='deleted') IS DISTINCT FROM (OLD.visibility='deleted') OR
   NEW.is_top IS DISTINCT FROM OLD.is_top OR NEW.sort_order IS DISTINCT FROM OLD.sort_order OR
   (NEW.admin_author_only IS DISTINCT FROM OLD.admin_author_only AND
    linjian_post_public(NEW) IS DISTINCT FROM linjian_post_public(OLD)))) THEN
  INSERT INTO post_order_versions(school_id,revision) VALUES(NEW.school_id,2)
   ON CONFLICT(school_id) DO UPDATE SET revision=post_order_versions.revision+1;
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION invalidate_school_hot_recommendations() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF linjian_post_public(NEW) THEN RETURN NULL; END IF;
    END IF;
    WITH previous AS MATERIALIZED (
        SELECT item.* FROM school_hot_recommendations item
        WHERE item.school_id = OLD.school_id AND item.post_id = OLD.id
          AND item.terminated_at IS NULL AND item.ends_at > statement_timestamp()
        FOR UPDATE
    ), changed AS (
        UPDATE school_hot_recommendations item
        SET terminated_at = statement_timestamp(), termination = 'post_unavailable', revision = item.revision + 1
        FROM previous WHERE item.id = previous.id
        RETURNING item.*, to_jsonb(previous) AS previous_value
    )
    INSERT INTO audit_events(id, school_id, action, object_id, detail)
    SELECT gen_random_uuid(), school_id, 'hot_ranking.recommendation.invalidated', id,
        jsonb_build_object('before', previous_value, 'after', to_jsonb(changed) - 'previous_value', 'reason', termination)
    FROM changed;
    RETURN NULL;
END $$;

CREATE FUNCTION linjian_author_avatar(author uuid, school uuid, kind text, target uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
    SELECT linjian_author_avatar_fields(author,school,kind,target) ||
        CASE WHEN badges='[]'::jsonb THEN '{}'::jsonb ELSE jsonb_build_object('verification_badges',badges) END
    FROM (SELECT linjian_verification_badges(author,school) AS badges) fields;
$$;

CREATE FUNCTION linjian_author_avatar_fields(author uuid, school uuid, kind text, target uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT coalesce((SELECT jsonb_build_object(
  'author_avatar_url',CASE WHEN u.avatar_asset_id IS NOT NULL THEN '/api/v1/schools/'||school||'/'||kind||'/'||target||'/author-avatar?v='||u.avatar_asset_id
   WHEN u.default_avatar_key IS NOT NULL THEN '/api/v1/miniapp/default-avatar-assets/'||u.default_avatar_key ELSE NULL END,
  'author_avatar_version',coalesce(u.avatar_asset_id::text,u.default_avatar_key))
 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id
 WHERE a.id=author AND a.lifecycle_state='active' AND a.active AND u.status='normal'),
 jsonb_build_object('author_avatar_url',NULL,'author_avatar_version',NULL));
$$;

CREATE FUNCTION linjian_bump_post_read_version(scope uuid) RETURNS void
    LANGUAGE sql
    AS $$
    INSERT INTO post_read_versions(school_id,version)
    SELECT id,gen_random_uuid() FROM schools WHERE id=scope
    ON CONFLICT(school_id) DO UPDATE SET version=EXCLUDED.version;
$$;

CREATE FUNCTION linjian_comment_disliked(school uuid, comment uuid, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS(SELECT 1 FROM comment_content_preferences WHERE school_id=school AND comment_id=comment AND account_id=viewer);
$$;

CREATE FUNCTION linjian_comment_document(c comments) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT to_jsonb(c)||jsonb_build_object(
  'author_name',coalesce((SELECT nickname FROM miniapp_users WHERE account_id=c.author_id),(SELECT display_name FROM accounts WHERE id=c.author_id)),
  'reply_context',CASE WHEN c.parent_id IS NULL THEN NULL ELSE coalesce((
   SELECT jsonb_build_object('state','available','id',parent.id,'author_id',parent.author_id,'author_name',coalesce(u.nickname,a.display_name),'excerpt',parent.content)
   FROM comments parent JOIN accounts a ON a.id=parent.author_id LEFT JOIN miniapp_users u ON u.account_id=a.id
   JOIN posts p ON p.id=parent.post_id AND p.school_id=parent.school_id
   JOIN accounts owner ON owner.id=p.author_id AND owner.lifecycle_state='active'
   WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id
    AND parent.audit_status='approved' AND parent.visibility='visible' AND NOT parent.deleted
    AND a.lifecycle_state='active' AND linjian_post_public(p)
  ),jsonb_build_object('state','unavailable')) END
 )||linjian_author_avatar(c.author_id,c.school_id,'comments',c.id);
$$;

CREATE FUNCTION linjian_comment_document(c comments, viewer uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT linjian_comment_document(c) || jsonb_build_object(
  'reply_context',CASE WHEN c.parent_id IS NULL THEN NULL
   WHEN EXISTS(SELECT 1 FROM comments parent WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id AND parent.audit_status='approved' AND linjian_comment_publicly_readable(parent,viewer))
    AND linjian_comment_disliked(c.school_id,c.parent_id,viewer)
   THEN jsonb_build_object('state','personally_hidden','id',c.parent_id)
   ELSE coalesce((
    SELECT jsonb_build_object('state','available','id',parent.id,'author_id',parent.author_id,'author_name',coalesce(u.nickname,a.display_name),'excerpt',parent.content)
    FROM comments parent JOIN accounts a ON a.id=parent.author_id LEFT JOIN miniapp_users u ON u.account_id=a.id
    WHERE parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id
      AND parent.audit_status='approved' AND linjian_comment_readable(parent,viewer)
   ),jsonb_build_object('state','unavailable')) END)||linjian_author_avatar(c.author_id,c.school_id,'comments',c.id);
$$;

CREATE FUNCTION linjian_comment_heat_eligible(item comments) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
    SELECT item.audit_status = 'approved' AND item.visibility = 'visible' AND NOT item.deleted
        AND EXISTS (SELECT 1 FROM accounts author WHERE author.id = item.author_id AND author.lifecycle_state = 'active')
$$;

CREATE FUNCTION linjian_comment_list_document(item comments, viewer uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT CASE WHEN linjian_comment_disliked(item.school_id,item.id,viewer) THEN
 jsonb_build_object('id',item.id,'school_id',item.school_id,'post_id',item.post_id,
  'parent_id',item.parent_id,'root_id',item.root_id,'state','personally_hidden',
  'target_type','comment','target_id',item.id,'author_id',item.author_id,
  'author_name',(SELECT coalesce(u.nickname,a.display_name) FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=item.author_id))
 ||linjian_author_avatar_fields(item.author_id,item.school_id,'comments',item.id)
 ELSE linjian_comment_document(item,viewer) END;
$$;

CREATE FUNCTION linjian_comment_list_readable(item comments, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT linjian_comment_publicly_readable(item,viewer)
 AND NOT linjian_post_disliked(item.school_id,item.post_id,viewer);
$$;

CREATE FUNCTION linjian_comment_live_reactions(school uuid, comment uuid) RETURNS SETOF uuid
    LANGUAGE sql STABLE
    AS $$
    SELECT reaction.account_id
    FROM comment_reactions reaction
    JOIN accounts voter ON voter.id = reaction.account_id
    WHERE reaction.school_id = school AND reaction.comment_id = comment
      AND voter.lifecycle_state = 'active'
$$;

CREATE FUNCTION linjian_comment_notifications(comment_uuid uuid) RETURNS void
    LANGUAGE sql
    AS $$
 WITH recipients AS (
  SELECT c.school_id,c.id AS comment_id,c.author_id AS sender,p.author_id AS recipient
  FROM comments c JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
  WHERE c.id=comment_uuid AND c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted
  UNION
  SELECT c.school_id,c.id,c.author_id,parent.author_id
  FROM comments c JOIN comments parent ON parent.id=c.parent_id AND parent.school_id=c.school_id AND parent.post_id=c.post_id
  WHERE c.id=comment_uuid AND c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted
 ), delivered AS (
  INSERT INTO comment_notification_deliveries(school_id,comment_id,account_id)
  SELECT DISTINCT r.school_id,r.comment_id,r.recipient FROM recipients r JOIN accounts a ON a.id=r.recipient
  WHERE r.recipient<>r.sender AND a.lifecycle_state='active'
  ON CONFLICT DO NOTHING RETURNING *
 )
 INSERT INTO notifications(id,school_id,account_id,kind,object_id)
 SELECT gen_random_uuid(),school_id,account_id,'comment',comment_id FROM delivered;
$$;

CREATE FUNCTION linjian_comment_publicly_readable(c comments, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT NOT c.deleted AND c.visibility='visible' AND EXISTS(
  SELECT 1 FROM posts p WHERE p.id=c.post_id AND p.school_id=c.school_id AND p.visibility<>'deleted'
   AND ((c.audit_status='approved' AND linjian_post_public(p)) OR (
    (p.author_id=viewer OR linjian_post_public(p)) AND (c.audit_status='approved' OR c.author_id=viewer)
    AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=c.author_id AND a.lifecycle_state='active')
    AND EXISTS(SELECT 1 FROM accounts owner WHERE owner.id=p.author_id AND owner.lifecycle_state='active')
   ))
 );
$$;

CREATE FUNCTION linjian_comment_readable(c comments, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT linjian_comment_publicly_readable(c,viewer)
 AND NOT linjian_comment_disliked(c.school_id,c.id,viewer)
 AND NOT linjian_post_disliked(c.school_id,c.post_id,viewer);
$$;

CREATE FUNCTION linjian_comment_root_assign() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE parent_root uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.id,NEW.school_id,NEW.post_id,NEW.parent_id,NEW.root_id) IS DISTINCT FROM (OLD.id,OLD.school_id,OLD.post_id,OLD.parent_id,OLD.root_id) THEN
   RAISE EXCEPTION 'Comment identity and reply relation are immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END IF;
 IF NEW.parent_id IS NULL THEN NEW.root_id:=NEW.id;
 ELSE
  SELECT root_id INTO parent_root FROM comments WHERE id=NEW.parent_id AND school_id=NEW.school_id AND post_id=NEW.post_id FOR KEY SHARE;
  -- Exact versioned snapshots may restore children before parents; deferred validation follows.
  NEW.root_id:=coalesce(parent_root,NEW.root_id);
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_comment_root_validate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE reached_root boolean;
BEGIN
 WITH RECURSIVE chain AS (
  SELECT c.id,c.parent_id,ARRAY[c.id] AS path FROM comments c WHERE c.id=NEW.id
  UNION ALL
  SELECT p.id,p.parent_id,c.path||p.id FROM chain c JOIN comments p ON p.id=c.parent_id
  WHERE p.school_id=NEW.school_id AND p.post_id=NEW.post_id AND NOT p.id=ANY(c.path) AND cardinality(c.path)<1024
 )
 SELECT EXISTS(SELECT 1 FROM chain WHERE id=NEW.root_id AND parent_id IS NULL) INTO reached_root;
 IF NOT reached_root THEN
  RAISE EXCEPTION 'Invalid, cyclic, or too deep comment parent chain (1024)' USING ERRCODE='23514';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM comments r WHERE r.id=NEW.root_id AND r.school_id=NEW.school_id AND r.post_id=NEW.post_id AND r.parent_id IS NULL AND r.root_id=r.id)
 OR (NEW.parent_id IS NULL AND NEW.root_id<>NEW.id)
 OR (NEW.parent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM comments p WHERE p.id=NEW.parent_id AND p.school_id=NEW.school_id AND p.post_id=NEW.post_id AND p.root_id=NEW.root_id)) THEN
  RAISE EXCEPTION 'Invalid comment thread relation' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;

CREATE FUNCTION linjian_comment_thread(r comments, viewer uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object('id',root.id,'school_id',root.school_id,'post_id',root.post_id,
  'root',CASE WHEN linjian_comment_list_readable(r,viewer) THEN linjian_comment_list_document(r,viewer) ELSE NULL END,
  'root_state',CASE WHEN NOT linjian_comment_list_readable(r,viewer) THEN 'unavailable' WHEN linjian_comment_disliked(root.school_id,root.id,viewer) THEN 'personally_hidden' ELSE 'available' END,
  'reply_count',(SELECT count(*) FROM comments item WHERE item.root_id=root.id AND item.id<>root.id AND item.school_id=root.school_id AND item.post_id=root.post_id AND item.audit_status='approved' AND linjian_comment_list_readable(item,viewer)),
  'has_more_replies',EXISTS(SELECT 1 FROM comments item WHERE item.root_id=root.id AND item.id<>root.id AND item.school_id=root.school_id AND item.post_id=root.post_id AND linjian_comment_list_readable(item,viewer) OFFSET 2 LIMIT 1),
  'replies',coalesce((SELECT jsonb_agg(doc ORDER BY created_at,id) FROM (
   SELECT linjian_comment_list_document(item,viewer) AS doc,item.created_at,item.id FROM comments item
   WHERE item.root_id=root.id AND item.id<>root.id AND item.school_id=root.school_id AND item.post_id=root.post_id AND linjian_comment_list_readable(item,viewer)
   ORDER BY item.created_at,item.id LIMIT 2
  ) preview),'[]'::jsonb)) FROM (SELECT r.*) root;
$$;

CREATE FUNCTION linjian_community_user(school uuid, member uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS(SELECT 1 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id
 JOIN school_memberships m ON m.account_id=a.id
 WHERE a.id=member AND a.active AND a.lifecycle_state='active' AND m.school_id=school AND m.role<>'revoked');
$$;

CREATE FUNCTION linjian_community_user_avatar(school uuid, member uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object(
  'avatar_url',CASE WHEN version IS NULL THEN NULL ELSE '/api/v1/schools/'||school||'/community-users/'||member||'/avatar?v='||version END,
  'avatar_version',version)
 FROM (SELECT coalesce(u.avatar_asset_id::text,u.default_avatar_key) AS version FROM miniapp_users u WHERE u.account_id=member) image;
$$;

CREATE FUNCTION linjian_delete_post_dependents() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 UPDATE comments SET deleted=true,revision=revision+1
 WHERE school_id=NEW.school_id AND post_id=NEW.id AND NOT deleted;
 DELETE FROM post_reactions WHERE school_id=NEW.school_id AND post_id=NEW.id;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_dm_epoch() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    INSERT INTO dm_account_state(account_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
    IF TG_OP = 'UPDATE' THEN
        IF NEW.bound_school_id IS DISTINCT FROM OLD.bound_school_id OR NEW.lifecycle_state IS DISTINCT FROM OLD.lifecycle_state THEN
            UPDATE dm_account_state SET school_epoch=school_epoch+1 WHERE account_id=NEW.id;
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE FUNCTION linjian_dm_participant() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS(SELECT 1 FROM dm_conversations c WHERE c.id=NEW.conversation_id
        AND NEW.principal_id IN(c.low_account_id,coalesce(c.high_account_id,c.official_identity_id))
        AND NEW.last_read_seq<=c.last_seq
        AND (NEW.principal_id=c.official_identity_id OR EXISTS(SELECT 1 FROM miniapp_users u JOIN accounts a ON a.id=u.account_id WHERE u.account_id=NEW.principal_id AND a.account_kind='ordinary'))) THEN
        RAISE EXCEPTION 'invalid direct message participant' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

CREATE FUNCTION linjian_dm_participant_count() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

CREATE FUNCTION linjian_dm_sender() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NOT EXISTS(SELECT 1 FROM dm_conversations c WHERE c.id=NEW.conversation_id AND NEW.seq<=c.last_seq AND
        ((NEW.sender_principal_id=c.official_identity_id AND NEW.operator_account_id IS NOT NULL AND c.kind='official'
            AND EXISTS(SELECT 1 FROM accounts a JOIN dm_official_agents g ON g.admin_account_id=a.id WHERE a.id=NEW.operator_account_id AND a.platform_admin AND a.active AND a.lifecycle_state='active' AND g.can_contact))
        OR (NEW.sender_principal_id IN(c.low_account_id,c.high_account_id) AND NEW.operator_account_id IS NULL))) THEN
        RAISE EXCEPTION 'invalid direct message sender' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
END $$;

CREATE FUNCTION linjian_dm_visible(conversation dm_conversations, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
    SELECT EXISTS(SELECT 1 FROM accounts a JOIN miniapp_users u ON u.account_id=a.id
        WHERE a.id=viewer AND a.active AND a.lifecycle_state='active'
          AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal')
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

CREATE FUNCTION linjian_guard_seed_post() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE kind text; scope uuid; batch_state text;
BEGIN
 IF TG_OP='UPDATE' AND (NEW.seed_batch_id,NEW.author_id,NEW.display_published_at,NEW.created_at) IS DISTINCT FROM (OLD.seed_batch_id,OLD.author_id,OLD.display_published_at,OLD.created_at) THEN
  RAISE EXCEPTION 'post identity and time are immutable' USING ERRCODE='23514';
 END IF;
 SELECT account_kind,bound_school_id INTO kind,scope FROM accounts WHERE id=NEW.author_id;
 IF NEW.created_via='seed' THEN
  SELECT state INTO batch_state FROM post_seed_batches WHERE id=NEW.seed_batch_id AND school_id=NEW.school_id FOR SHARE;
  IF kind<>'simulated' OR scope IS DISTINCT FROM NEW.school_id OR batch_state IS NULL
   OR (TG_OP='INSERT' AND batch_state<>'preview') THEN
   RAISE EXCEPTION 'invalid seed provenance' USING ERRCODE='23514';
  END IF;
  IF batch_state='revoked' AND (NEW.visibility='visible' OR NEW.audit_status='approved' AND (TG_OP='INSERT' OR OLD.audit_status<>'approved')) THEN
   RAISE EXCEPTION 'revoked seed content cannot be republished' USING ERRCODE='23514';
  END IF;
 ELSIF kind='simulated' THEN
  RAISE EXCEPTION 'simulated author requires seed provenance' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_hidden_post(item posts) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object('id',item.id,'school_id',item.school_id,'state','personally_hidden',
  'target_type','post','target_id',item.id,'author_id',item.author_id,
  'author_name',coalesce(u.nickname,a.display_name))
  ||linjian_author_avatar_fields(item.author_id,item.school_id,'posts',item.id)
 FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id
 WHERE a.id=item.author_id AND a.lifecycle_state='active';
$$;

CREATE FUNCTION linjian_invalidate_post_read() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF TG_OP <> 'INSERT' THEN
        PERFORM linjian_bump_post_read_version(OLD.school_id);
    END IF;
    IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.school_id <> OLD.school_id) THEN
        PERFORM linjian_bump_post_read_version(NEW.school_id);
    END IF;
    RETURN NULL;
END $$;

CREATE FUNCTION linjian_live_post_dependent() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE parent_visibility text;
BEGIN
 IF TG_TABLE_NAME='comments' AND (to_jsonb(NEW)->>'deleted')::boolean THEN
  RETURN NEW;
 END IF;
 SELECT visibility INTO parent_visibility FROM posts
 WHERE school_id=NEW.school_id AND id=NEW.post_id FOR SHARE;
 IF parent_visibility IS NULL OR parent_visibility='deleted' THEN
  RAISE EXCEPTION 'Deleted post cannot have live dependents'
   USING ERRCODE='23514',CONSTRAINT='live_post_dependent';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_ordinary_actor() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE subject uuid;
BEGIN
 subject := (to_jsonb(NEW)->>TG_ARGV[0])::uuid;
 IF EXISTS(SELECT 1 FROM accounts WHERE id=subject AND account_kind='simulated') THEN
  RAISE EXCEPTION 'simulated account cannot authenticate or act' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_post_disliked(school uuid, post uuid, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS(SELECT 1 FROM post_content_preferences WHERE school_id=school AND post_id=post AND account_id=viewer);
$$;

CREATE FUNCTION linjian_post_document(item posts) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT linjian_privacy_projection(linjian_private_post_document(item))
$$;

CREATE FUNCTION linjian_post_image_ids(object uuid) RETURNS uuid[]
    LANGUAGE sql STABLE
    AS $$
 SELECT coalesce(array_agg(asset_id ORDER BY position),'{}') FROM post_images WHERE post_id=object
$$;

CREATE FUNCTION linjian_post_image_items(object uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('asset_id',f.id,'position',i.position,
  'url','/api/v1/schools/'||i.school_id||'/media/'||f.id,
  'thumbnail_url','/api/v1/schools/'||i.school_id||'/media/'||f.id||'?variant=feed',
  'width',f.width,'height',f.height,'mime_type',f.mime_type,'size_bytes',f.size_bytes) ORDER BY i.position),'[]')
 FROM post_images i JOIN file_assets f ON f.id=i.asset_id WHERE i.post_id=object
$$;

CREATE FUNCTION linjian_post_image_key(object uuid) RETURNS text
    LANGUAGE sql STABLE
    AS $$
 SELECT array_to_string(linjian_post_image_ids(object),',')
$$;

CREATE FUNCTION linjian_post_image_urls(object uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT coalesce(jsonb_agg('/api/v1/schools/'||school_id||'/media/'||asset_id ORDER BY position),'[]')
 FROM post_images WHERE post_id=object
$$;

CREATE FUNCTION linjian_post_images_consistent() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE object uuid; expected text; total integer; last_position integer;
BEGIN
 FOR object IN SELECT DISTINCT (entry->>(CASE WHEN TG_TABLE_NAME='posts' THEN 'id' ELSE 'post_id' END))::uuid
  FROM (VALUES(to_jsonb(NEW)),(to_jsonb(OLD))) versions(entry) WHERE entry IS NOT NULL LOOP
  SELECT image_digest INTO expected FROM posts WHERE id=object;
  IF NOT FOUND THEN CONTINUE; END IF;
  SELECT count(*),max(position) INTO total,last_position FROM post_images WHERE post_id=object;
  IF expected IS DISTINCT FROM linjian_post_image_key(object) OR (total>0 AND last_position<>total-1) THEN
   RAISE EXCEPTION 'Invalid ordered post images' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
  END IF;
 END LOOP;
 RETURN NULL;
END $$;

CREATE FUNCTION linjian_post_list_document(item posts, viewer uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT CASE WHEN linjian_post_disliked(item.school_id,item.id,viewer) THEN linjian_hidden_post(item)
 ELSE linjian_public_post(item)||jsonb_build_object(
  'author_name',(SELECT coalesce(u.nickname,a.display_name) FROM accounts a LEFT JOIN miniapp_users u ON u.account_id=a.id WHERE a.id=item.author_id),
  'like_count',(SELECT count(*) FROM post_reactions WHERE school_id=item.school_id AND post_id=item.id AND kind='like'),
  'collect_count',(SELECT count(*) FROM post_reactions WHERE school_id=item.school_id AND post_id=item.id AND kind='collect'),
  'comment_count',(SELECT count(*) FROM comments WHERE school_id=item.school_id AND post_id=item.id AND audit_status='approved' AND visibility='visible' AND NOT deleted)) END;
$$;

CREATE FUNCTION linjian_post_public(item posts) RETURNS boolean
    LANGUAGE sql STABLE PARALLEL SAFE
    AS $$
 SELECT linjian_post_public_at(item,statement_timestamp())
$$;

CREATE FUNCTION linjian_post_public_at(item posts, visible_at timestamp with time zone) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
 SELECT NOT item.admin_author_only AND item.audience='public' AND item.audit_status='approved' AND item.visibility='visible'
 AND (item.created_via<>'seed' OR item.display_published_at<=visible_at)
$$;

CREATE FUNCTION linjian_privacy_apply(document jsonb, accounts_map jsonb, posts_map jsonb, comments_map jsonb, public_post_schools jsonb, public_comment_schools jsonb, post_attributes boolean DEFAULT false, comment_attributes boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE result jsonb; field record; subject text; post_fields jsonb; comment_fields jsonb;
 private boolean := false; related_private boolean := false; public_post_text boolean := false; public_comment_text boolean := false; public_root boolean := false; public_quote boolean := false;
BEGIN
 IF jsonb_typeof(document)='array' THEN
  SELECT coalesce(jsonb_agg(linjian_privacy_apply(value,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools)),'[]') INTO result FROM jsonb_array_elements(document);
  RETURN result;
 END IF;
 IF jsonb_typeof(document)<>'object' THEN RETURN document; END IF;
 subject:=coalesce(document->>'_privacy_subject_id',document->>'author_id',document->>'account_id',document->>'actor_id',document->>'id');
 IF subject IS NOT NULL THEN
  private:=accounts_map ? subject;
 END IF;
 IF NOT private AND document ? 'id' THEN
  subject:=coalesce(posts_map->>(document->>'id'),comments_map->>(document->>'id'));
  private:=subject IS NOT NULL;
 END IF;
 post_fields:=CASE WHEN document->>'type' IN ('posts','post-summaries','post-management','post-reviews') THEN document->'attributes'
  WHEN NOT (document ? 'attributes') THEN document END;
 public_post_text:=post_attributes OR coalesce(
  public_post_schools->>(document->>'id')=post_fields->>'school_id'
  AND post_fields->>'audit_status'='approved' AND post_fields->>'visibility'='visible'
  AND coalesce(post_fields->>'audience','public')='public'
  AND coalesce(post_fields->>'admin_author_only','false')='false',false);
 comment_fields:=CASE WHEN document->>'type'='comments' THEN document->'attributes'
  WHEN NOT (document ? 'attributes') THEN document END;
 public_comment_text:=comment_attributes OR coalesce(
  public_comment_schools->>(document->>'id')=comment_fields->>'school_id'
  AND comment_fields->>'audit_status'='approved' AND comment_fields->>'visibility'='visible'
  AND comment_fields->'deleted'='false'::jsonb,false);
 public_root:=coalesce(public_comment_schools->>(document->'root'->>'id')=document->>'school_id'
  AND document->'root'->>'post_id'=document->>'post_id' AND document ? 'root_state',false);
 public_quote:=public_comment_text AND coalesce(
  public_comment_schools->>(document->'reply_context'->>'id')=document->>'school_id'
  AND document->'reply_context'->>'id'=document->>'parent_id'
  AND document->'reply_context'->>'state'='available',false);
 result:='{}';
 related_private:=coalesce(posts_map ? coalesce(document->>'post_id',document->>'object_id'),false) OR coalesce(comments_map ? (document->>'object_id'),false) OR coalesce(accounts_map ? (document->>'object_id'),false);
 FOR field IN SELECT key,value FROM jsonb_each(document) LOOP
  IF field.key='_privacy_subject_id' THEN CONTINUE;
  ELSIF (private OR public_comment_text) AND field.key='attributes' AND jsonb_typeof(field.value)='object' THEN
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(
    CASE WHEN private THEN field.value||jsonb_build_object('_privacy_subject_id',subject) ELSE field.value END,
    accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools,public_post_text,public_comment_text));
  ELSIF public_post_text AND NOT related_private AND field.key IN ('title','content','display_label','excerpt') AND jsonb_typeof(field.value)='string' THEN
   result:=result||jsonb_build_object(field.key,field.value);
  ELSIF public_comment_text AND field.key IN ('content','excerpt') AND jsonb_typeof(field.value)='string' THEN
   result:=result||jsonb_build_object(field.key,field.value);
  ELSIF public_quote AND field.key='reply_context' THEN
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(field.value,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools,false,true));
  ELSIF related_private AND NOT public_comment_text AND field.key='reply_context' THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN jsonb_typeof(field.value)='object' THEN '{"state":"unavailable"}'::jsonb ELSE 'null'::jsonb END);
  ELSIF related_private AND NOT public_root AND field.key='root' THEN
   result:=result||jsonb_build_object(field.key,'null'::jsonb);
  ELSIF related_private AND field.key IN ('post_display_label','content','title','body','text','excerpt','summary','review_note','reason','resolution','result_reason') THEN
   result:=result||jsonb_build_object(field.key,'内容隐私处理中');
  ELSIF (private OR related_private) AND field.key='message' THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN jsonb_typeof(field.value)='string' THEN to_jsonb('内容隐私处理中'::text) ELSE 'null'::jsonb END);
  ELSIF private AND field.key='image_count' AND document ? 'image_previews' THEN
   result:=result||jsonb_build_object(field.key,0);
  ELSIF private AND field.key='tags' THEN
   result:=result||jsonb_build_object(field.key,'[]'::jsonb);
  ELSIF (private OR related_private) AND field.key IN ('detail','publication','preparation','payload','request_body','receipt_summary','cover_image','link','content_snapshot') THEN
   result:=result||jsonb_build_object(field.key,'null'::jsonb);
  ELSIF private AND field.key IN ('author_id','account_id','actor_id','avatar_url','avatar_asset_id','mobile','phone','masked_phone','username','school_name','declared_student_name','declared_student_number','submitted_ip','documents','history','detail','images','image_asset_ids','image_items','image_previews','cover','source_projection','author_avatar','author_avatar_url','author_avatar_version') THEN
   result:=result||jsonb_build_object(field.key,CASE WHEN field.key IN ('images','image_asset_ids','image_items','image_previews','documents','history') THEN '[]'::jsonb ELSE 'null'::jsonb END);
  ELSIF private AND field.key='contact' THEN
   result:=result||jsonb_build_object(field.key,'');
  ELSIF private AND field.key IN ('nickname','display_name','author_nickname','author_name') THEN
   result:=result||jsonb_build_object(field.key,'账号已注销');
  ELSIF private AND field.key IN ('content','title','display_label','post_display_label','body','text','message','excerpt','summary','review_note','reason','resolution','result_reason') THEN
   result:=result||jsonb_build_object(field.key,'内容隐私处理中');
  ELSE
   result:=result||jsonb_build_object(field.key,linjian_privacy_apply(field.value,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools));
  END IF;
 END LOOP;
 IF NOT public_quote AND result->'reply_context'->>'account_state'='cancelled' THEN
  result:=jsonb_set(result,'{reply_context}','{"state":"unavailable"}'::jsonb);
 END IF;
 IF NOT public_root AND result->'root'->>'account_state'='cancelled' THEN
  result:=jsonb_set(result,'{root}','null'::jsonb);
 END IF;
 IF private THEN result:=result||jsonb_build_object('account_state','cancelled'); END IF;
 IF private AND document->>'type'='hot-posts'
  AND public_post_schools->>(document->>'id')=document->'attributes'->>'school_id'
  AND jsonb_typeof(document->'attributes'->'display_label')='string' THEN
  result:=jsonb_set(result,'{attributes,display_label}',document->'attributes'->'display_label');
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION linjian_privacy_projection(document jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    AS $_$
DECLARE subjects uuid[]; accounts_map jsonb; posts_map jsonb; comments_map jsonb; public_post_schools jsonb; public_comment_schools jsonb;
BEGIN
 WITH RECURSIVE nodes(value) AS (
  SELECT document
  UNION ALL
  SELECT child.value FROM nodes CROSS JOIN LATERAL (
   SELECT value FROM jsonb_each(CASE WHEN jsonb_typeof(nodes.value)='object' THEN nodes.value ELSE '{}'::jsonb END)
   UNION ALL
   SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(nodes.value)='array' THEN nodes.value ELSE '[]'::jsonb END)
  ) child
 )
 SELECT coalesce(array_agg(DISTINCT field.value::uuid),'{}'::uuid[]) INTO subjects
 FROM nodes CROSS JOIN LATERAL jsonb_each_text(CASE WHEN jsonb_typeof(nodes.value)='object' THEN nodes.value ELSE '{}'::jsonb END) field
 WHERE field.key IN ('_privacy_subject_id','author_id','account_id','actor_id','id','post_id','object_id')
 AND field.value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
 SELECT
  coalesce((SELECT jsonb_object_agg(id::text,true) FROM accounts WHERE id=ANY(subjects || ARRAY(SELECT author_id FROM posts WHERE id=ANY(subjects) UNION SELECT author_id FROM comments WHERE id=ANY(subjects))) AND lifecycle_state<>'active'),'{}'::jsonb),
  coalesce(post_privacy.authors,'{}'::jsonb),
  coalesce(comment_privacy.authors,'{}'::jsonb),
  coalesce(post_privacy.public_schools,'{}'::jsonb),
  coalesce(comment_privacy.public_schools,'{}'::jsonb)
 INTO accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools
 FROM (
  SELECT jsonb_object_agg(p.id::text,p.author_id::text) AS authors,
   jsonb_object_agg(p.id::text,p.school_id::text) FILTER (WHERE linjian_post_public(p)) AS public_schools
  FROM posts p JOIN accounts a ON a.id=p.author_id WHERE p.id=ANY(subjects) AND a.lifecycle_state<>'active'
 ) post_privacy CROSS JOIN (
  SELECT jsonb_object_agg(c.id::text,c.author_id::text) FILTER (WHERE a.lifecycle_state<>'active') AS authors,
   jsonb_object_agg(c.id::text,c.school_id::text) FILTER (WHERE c.audit_status='approved' AND c.visibility='visible' AND NOT c.deleted AND linjian_post_public(p)) AS public_schools
  FROM comments c JOIN accounts a ON a.id=c.author_id JOIN posts p ON p.id=c.post_id AND p.school_id=c.school_id
  WHERE c.id=ANY(subjects)
 ) comment_privacy;
 RETURN linjian_privacy_apply(document,accounts_map,posts_map,comments_map,public_post_schools,public_comment_schools);
END $_$;

CREATE FUNCTION linjian_private_post_document(item posts) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT (to_jsonb(item)-'image_digest')||jsonb_build_object(
  'images',linjian_post_image_urls(item.id),'image_asset_ids',linjian_post_image_ids(item.id),
  'image_items',linjian_post_image_items(item.id))
$$;

CREATE FUNCTION linjian_profile_post_readable(item posts, viewer uuid) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT item.visibility<>'deleted' AND (item.author_id=viewer OR linjian_post_public(item))
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=item.author_id AND a.lifecycle_state='active');
$$;

CREATE FUNCTION linjian_public_post(item posts) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
 SELECT jsonb_build_object('id',item.id,'school_id',item.school_id,'author_id',item.author_id,'title',item.title,'content',item.content,'images',linjian_post_image_urls(item.id),'image_items',linjian_post_image_items(item.id),'image_asset_ids',linjian_post_image_ids(item.id),'tags',item.tags,'audit_status',item.audit_status,'visibility',item.visibility,'audience',item.audience,'browse',item.browse,'is_top',item.is_top,'revision',item.revision,'display_published_at',item.display_published_at)||linjian_author_avatar(item.author_id,item.school_id,'posts',item.id)
$$;

CREATE FUNCTION linjian_seed_batch_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF (NEW.school_id,NEW.created_by,NEW.preview_digest,NEW.policy_digest,NEW.preview_payload,NEW.created_at,NEW.name,NEW.expires_at) IS DISTINCT FROM (OLD.school_id,OLD.created_by,OLD.preview_digest,OLD.policy_digest,OLD.preview_payload,OLD.created_at,OLD.name,OLD.expires_at)
 OR NEW.revision<>OLD.revision+1
 OR (OLD.state='committed' AND (NEW.committed_at,NEW.commit_idempotency_key,NEW.commit_request_digest) IS DISTINCT FROM (OLD.committed_at,OLD.commit_idempotency_key,OLD.commit_request_digest))
 OR NOT ((OLD.state='preview' AND NEW.state='committed') OR (OLD.state='committed' AND NEW.state='revoked')) THEN
  RAISE EXCEPTION 'invalid batch transition' USING ERRCODE='23514';
 END IF;
 IF NEW.state='revoked' AND EXISTS(SELECT 1 FROM posts WHERE seed_batch_id=NEW.id AND visibility NOT IN ('offline','deleted')) THEN
  RAISE EXCEPTION 'batch posts must be offline before revoke' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_seed_item_consistent() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM posts p JOIN post_seed_items i ON i.post_id=p.id AND i.batch_id=p.seed_batch_id AND i.school_id=p.school_id AND i.author_id=p.author_id WHERE p.id=NEW.post_id) THEN
  RAISE EXCEPTION 'seed item mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_seed_post_consistent() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.created_via='seed' AND NOT EXISTS(SELECT 1 FROM post_seed_items i WHERE i.post_id=NEW.id AND i.batch_id=NEW.seed_batch_id AND i.school_id=NEW.school_id AND i.author_id=NEW.author_id) THEN
  RAISE EXCEPTION 'seed post requires batch item' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER comment_live_post BEFORE INSERT OR UPDATE ON comments FOR EACH ROW EXECUTE FUNCTION linjian_live_post_dependent();

CREATE TRIGGER comment_root_assign BEFORE INSERT OR UPDATE ON comments FOR EACH ROW EXECUTE FUNCTION linjian_comment_root_assign();

CREATE CONSTRAINT TRIGGER comment_root_validate AFTER INSERT OR UPDATE ON comments DEFERRABLE INITIALLY IMMEDIATE FOR EACH ROW EXECUTE FUNCTION linjian_comment_root_validate();

CREATE TRIGGER dm_account_epoch AFTER INSERT OR UPDATE OF bound_school_id, lifecycle_state ON accounts FOR EACH ROW EXECUTE FUNCTION linjian_dm_epoch();

CREATE CONSTRAINT TRIGGER dm_conversation_participant_count AFTER INSERT ON dm_conversations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_dm_participant_count();

CREATE CONSTRAINT TRIGGER dm_exact_participants AFTER INSERT OR DELETE OR UPDATE ON dm_participants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_dm_participant_count();

CREATE TRIGGER dm_participant_scope BEFORE INSERT OR UPDATE ON dm_participants FOR EACH ROW EXECUTE FUNCTION linjian_dm_participant();

CREATE TRIGGER dm_sender_scope BEFORE INSERT OR UPDATE OF conversation_id, sender_principal_id, operator_account_id ON dm_messages FOR EACH ROW EXECUTE FUNCTION linjian_dm_sender();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON cases FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER forum_post_order_metadata BEFORE INSERT OR UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION forum_post_order_metadata();

CREATE CONSTRAINT TRIGGER forum_post_order_version AFTER INSERT OR UPDATE ON posts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION forum_post_order_version();

CREATE TRIGGER ordinary_activity BEFORE INSERT OR UPDATE ON statistics_activity_events FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_authorization BEFORE INSERT OR UPDATE ON school_member_authorizations FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_batch_actor BEFORE INSERT OR UPDATE ON post_seed_batches FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('created_by');

CREATE TRIGGER ordinary_case BEFORE INSERT OR UPDATE ON cases FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_comment BEFORE INSERT OR UPDATE ON comments FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('author_id');

CREATE TRIGGER ordinary_comment_reaction BEFORE INSERT OR UPDATE ON comment_reactions FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_follow BEFORE INSERT OR UPDATE ON follows FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('follower_id');

CREATE TRIGGER ordinary_identity BEFORE INSERT OR UPDATE ON miniapp_identities FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_membership BEFORE INSERT OR UPDATE ON school_memberships FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_override BEFORE INSERT OR UPDATE ON school_member_permission_overrides FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_reaction BEFORE INSERT OR UPDATE ON post_reactions FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_registration BEFORE INSERT OR UPDATE ON statistics_registrations FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER ordinary_sessions BEFORE INSERT OR UPDATE ON sessions FOR EACH ROW EXECUTE FUNCTION linjian_ordinary_actor('account_id');

CREATE TRIGGER post_delete_dependents AFTER UPDATE OF visibility ON posts FOR EACH ROW WHEN (((old.visibility IS DISTINCT FROM new.visibility) AND (new.visibility = 'deleted'::text))) EXECUTE FUNCTION linjian_delete_post_dependents();

CREATE CONSTRAINT TRIGGER post_image_digest_consistent AFTER INSERT OR UPDATE ON posts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_post_images_consistent();

CREATE CONSTRAINT TRIGGER post_images_consistent AFTER INSERT OR DELETE OR UPDATE ON post_images DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_post_images_consistent();

CREATE CONSTRAINT TRIGGER post_read_version_change AFTER UPDATE ON posts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (((((((((((((((((old.school_id IS DISTINCT FROM new.school_id) OR (old.id IS DISTINCT FROM new.id)) OR (old.author_id IS DISTINCT FROM new.author_id)) OR (old.title IS DISTINCT FROM new.title)) OR (old.content IS DISTINCT FROM new.content)) OR (old.tags IS DISTINCT FROM new.tags)) OR (old.audit_status IS DISTINCT FROM new.audit_status)) OR (old.visibility IS DISTINCT FROM new.visibility)) OR (old.audience IS DISTINCT FROM new.audience)) OR (old.admin_author_only IS DISTINCT FROM new.admin_author_only)) OR (old.revision IS DISTINCT FROM new.revision)) OR (old.is_top IS DISTINCT FROM new.is_top)) OR (old.sort_order IS DISTINCT FROM new.sort_order)) OR (old.display_published_at IS DISTINCT FROM new.display_published_at)) OR (old.created_via IS DISTINCT FROM new.created_via)) OR (old.image_digest IS DISTINCT FROM new.image_digest))) EXECUTE FUNCTION linjian_invalidate_post_read();

CREATE CONSTRAINT TRIGGER post_read_version_images AFTER INSERT OR DELETE OR UPDATE ON post_images DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_invalidate_post_read();

CREATE CONSTRAINT TRIGGER post_read_version_insert_delete AFTER INSERT OR DELETE ON posts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_invalidate_post_read();

CREATE TRIGGER reaction_live_post BEFORE INSERT OR UPDATE ON post_reactions FOR EACH ROW EXECUTE FUNCTION linjian_live_post_dependent();

CREATE TRIGGER school_hot_recommendation_deletion AFTER DELETE ON posts FOR EACH ROW EXECUTE FUNCTION invalidate_school_hot_recommendations();

CREATE TRIGGER school_hot_recommendation_invalidation AFTER UPDATE ON posts FOR EACH ROW WHEN ((((((old.audience IS DISTINCT FROM new.audience) OR (old.audit_status IS DISTINCT FROM new.audit_status)) OR (old.visibility IS DISTINCT FROM new.visibility)) OR (old.admin_author_only IS DISTINCT FROM new.admin_author_only)) OR (old.display_published_at IS DISTINCT FROM new.display_published_at))) EXECUTE FUNCTION invalidate_school_hot_recommendations();

CREATE TRIGGER seed_batch_guard BEFORE UPDATE ON post_seed_batches FOR EACH ROW EXECUTE FUNCTION linjian_seed_batch_guard();

CREATE CONSTRAINT TRIGGER seed_item_consistent AFTER INSERT ON post_seed_items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_seed_item_consistent();

CREATE CONSTRAINT TRIGGER seed_post_consistent AFTER INSERT ON posts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION linjian_seed_post_consistent();

CREATE TRIGGER seed_post_guard BEFORE INSERT OR UPDATE ON posts FOR EACH ROW EXECUTE FUNCTION linjian_guard_seed_post();
