SET LOCAL check_function_bodies = off;

CREATE FUNCTION forum_create_school_authorization_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 INSERT INTO school_authorization_guards(school_id) VALUES(NEW.id);
 RETURN NEW;
END $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

CREATE FUNCTION forum_has_permission(actor uuid, school uuid, permission text) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT EXISTS(
 SELECT 1 FROM accounts a JOIN schools s ON s.id=school
 CROSS JOIN LATERAL jsonb_array_elements(forum_permission_catalog()) p
 LEFT JOIN school_memberships m ON m.school_id=s.id AND m.account_id=a.id
 LEFT JOIN school_member_permission_overrides o ON o.school_id=s.id AND o.account_id=a.id AND o.permission_key=permission
 WHERE a.id=actor AND a.active AND p->>'key'=permission
 AND (a.platform_admin OR (s.active AND m.role IN ('admin','operator')
 AND (p->'applicable_roles') ? m.role
 AND CASE WHEN o.effect='deny' THEN false WHEN o.effect='allow' THEN true ELSE coalesce((p->'default_by_role'->>m.role)::boolean,false) END)))
$$;

CREATE FUNCTION forum_permission_catalog() RETURNS jsonb
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$SELECT '[{"id": "P01", "key": "content.post.read", "name": "查看帖子", "group": "内容治理", "requires": [], "high_risk": false, "description": "管理列表、筛选、详情、待审/隐藏内容、审核记录及授权附件；推荐记录只读，不含重试/终止 Outbox", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P02", "key": "content.post.review", "name": "审核帖子", "group": "内容治理", "requires": ["content.post.read"], "high_risk": false, "description": "通过、驳回帖子；不含修改正文或上下架", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P03", "key": "content.post.edit", "name": "编辑帖子", "group": "内容治理", "requires": ["content.post.read"], "high_risk": false, "description": "修改已有本校帖子的正文、标题、图片与标签；不含平台代发/导入", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P04", "key": "content.post.visibility", "name": "帖子上架/下架", "group": "内容治理", "requires": ["content.post.read"], "high_risk": false, "description": "改变帖子展示状态；不替代审核，不包含删除", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P05", "key": "content.post.pin", "name": "帖子置顶与排序", "group": "内容治理", "requires": ["content.post.read"], "high_risk": false, "description": "置顶、取消置顶及帖子管理排序", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P06", "key": "content.post.delete", "name": "删除帖子", "group": "内容治理", "requires": ["content.post.read"], "high_risk": true, "description": "删除已有帖子；不授予恢复或清库能力", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P07", "key": "post.recommend", "name": "推荐/重推帖子", "group": "内容治理", "requires": ["content.post.read"], "high_risk": true, "description": "允许预览并提交帖子推荐；帖子仍需满足发布要求、操作频率限制和接收方配置要求，系统会检查重复提交", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P08", "key": "content.comment.read", "name": "查看评论", "group": "内容治理", "requires": [], "high_risk": false, "description": "评论管理列表、筛选、正文、审核记录及所属帖子最小上下文", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P09", "key": "content.comment.review", "name": "审核评论", "group": "内容治理", "requires": ["content.comment.read"], "high_risk": false, "description": "通过、驳回评论", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P10", "key": "content.comment.visibility", "name": "评论显示/隐藏", "group": "内容治理", "requires": ["content.comment.read"], "high_risk": false, "description": "隐藏、恢复展示；不等于审核或删除", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P11", "key": "content.comment.delete", "name": "删除评论", "group": "内容治理", "requires": ["content.comment.read"], "high_risk": true, "description": "管理员删除本校评论；运营获授权也可执行；不影响社区删除本人评论规则", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P12", "key": "content.case.read", "name": "查看举报与反馈工单", "group": "内容治理", "requires": [], "high_risk": false, "description": "case 列表、详情、联系信息及证据；不附赠目标帖子完整管理读取", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P13", "key": "content.case.resolve", "name": "处理举报与反馈工单", "group": "内容治理", "requires": ["content.case.read"], "high_risk": false, "description": "resolved/dismissed 与处理说明；不包含删除工单、直接删帖或封禁", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P18", "key": "operation.banner.read", "name": "查看首页广告位", "group": "运营展示", "requires": [], "high_risk": false, "description": "本校广告列表、详情、图片和已有曝光/点击汇总", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P19", "key": "operation.banner.create", "name": "新增首页广告位", "group": "运营展示", "requires": ["operation.banner.read"], "high_risk": false, "description": "新建本校广告和必需上传；只可选择本校已发布可见帖作为落地目标", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P20", "key": "operation.banner.update", "name": "编辑首页广告位", "group": "运营展示", "requires": ["operation.banner.read"], "high_risk": false, "description": "修改、启停、投放时间和排序字段", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P21", "key": "operation.banner.delete", "name": "删除首页广告位", "group": "运营展示", "requires": ["operation.banner.read"], "high_risk": true, "description": "删除本校广告", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P22", "key": "operation.feedback.read", "name": "查看投诉反馈", "group": "运营展示", "requires": [], "high_risk": false, "description": "运营投诉列表、详情及授权图片；与 case 工单区分", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P23", "key": "operation.feedback.delete", "name": "删除投诉反馈", "group": "运营展示", "requires": ["operation.feedback.read"], "high_risk": true, "description": "删除运营投诉记录；不提供 case 删除或用户封禁", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P26", "key": "school.home_menu.read", "name": "查看首页菜单/话题", "group": "菜单与屏蔽词", "requires": [], "high_risk": false, "description": "标签菜单、筛选项及现有配置读取", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P27", "key": "school.home_menu.write", "name": "新增/编辑首页菜单", "group": "菜单与屏蔽词", "requires": ["school.home_menu.read"], "high_risk": false, "description": "标签名称、展示状态、启用状态；不包含删除、批量排序或导入", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P28", "key": "school.home_menu.delete", "name": "删除首页菜单项", "group": "菜单与屏蔽词", "requires": ["school.home_menu.read"], "high_risk": true, "description": "删除本校菜单标签", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P29", "key": "school.home_menu.reorder", "name": "调整首页菜单顺序", "group": "菜单与屏蔽词", "requires": ["school.home_menu.read"], "high_risk": false, "description": "现有菜单排序提交", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P30", "key": "school.home_menu.settings.update", "name": "修改首页菜单设置", "group": "菜单与屏蔽词", "requires": ["school.home_menu.read"], "high_risk": false, "description": "菜单模块现有独立设置，不等于学校审核策略", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P31", "key": "school.home_menu.import", "name": "导入首页菜单", "group": "菜单与屏蔽词", "requires": ["school.home_menu.read", "school.home_menu.write"], "high_risk": false, "description": "本项目现有导入预览及确认；不连接 wxrobot 数据库或服务", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P32", "key": "school.blocked_word.read", "name": "查看屏蔽词", "group": "菜单与屏蔽词", "requires": [], "high_risk": false, "description": "本校词库及对本校生效的平台规则只读", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P33", "key": "school.blocked_word.write", "name": "新增/编辑屏蔽词", "group": "菜单与屏蔽词", "requires": ["school.blocked_word.read"], "high_risk": false, "description": "本校词条、备注、启停；不改变平台词库", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P34", "key": "school.blocked_word.delete", "name": "删除屏蔽词", "group": "菜单与屏蔽词", "requires": ["school.blocked_word.read"], "high_risk": true, "description": "删除本校词条", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P35", "key": "school.blocked_word.reorder", "name": "调整屏蔽词顺序", "group": "菜单与屏蔽词", "requires": ["school.blocked_word.read"], "high_risk": false, "description": "本校现有排序流程", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P36", "key": "school.blocked_word.import", "name": "导入屏蔽词", "group": "菜单与屏蔽词", "requires": ["school.blocked_word.read", "school.blocked_word.write"], "high_risk": false, "description": "词库导入预览与确认", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P37", "key": "school.profile.read", "name": "查看学校后台资料", "group": "学校与管理", "requires": [], "high_risk": false, "description": "本校后台资料；公开目录另走公开/社区规则", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P38", "key": "school.profile.update", "name": "修改学校展示资料", "group": "学校与管理", "requires": ["school.profile.read"], "high_risk": false, "description": "学校名称、地区、图标、主题等学校可改字段；不含创建、启停、删除学校", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P39", "key": "school.review_settings.update", "name": "修改帖子/评论审核策略", "group": "学校与管理", "requires": ["school.profile.read"], "high_risk": true, "description": "手动/自动审核设置，字段白名单严格分离", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P40", "key": "school.user.read", "name": "查看本校用户", "group": "学校与管理", "requires": [], "high_risk": false, "description": "用户列表、详情、已有状态历史和授权头像；不包含平台范围搜索", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P41", "key": "school.user.status.update", "name": "封禁/解封本校用户", "group": "学校与管理", "requires": ["school.user.read"], "high_risk": true, "description": "本校用户状态修改；不含手机号纠正、学校纠正、后台账号启停", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P44", "key": "statistics.school.read", "name": "查看本校业务统计", "group": "学校与管理", "requires": [], "high_risk": false, "description": "查看本校统计和已生成且有权查看的报告；不包含全站汇总或跨校比较", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P45", "key": "statistics.school.export", "name": "导出本校业务统计", "group": "学校与管理", "requires": ["statistics.school.read"], "high_risk": false, "description": "将已生成的本校统计报告导出为 CSV，下载时会再次检查查看和导出权限", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P46", "key": "content.simulation.manage", "name": "管理仿真发帖", "group": "内容治理", "requires": ["content.post.read"], "high_risk": true, "description": "学校管理员及运营发布和管理仿真帖子、模拟作者与批次；审核、人工推荐与来源重试另需权限", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P56", "key": "operation.report.read", "name": "运营报表：查看", "group": "服务运营", "requires": [], "high_risk": false, "description": "仅限当前学校，不授予平台目标审核或合作凭据访问权限", "default_by_role": {"admin": true, "operator": true}, "applicable_roles": ["admin", "operator"]}, {"id": "P57", "key": "operation.report.export", "name": "运营报表：导出", "group": "服务运营", "requires": ["operation.report.read"], "high_risk": true, "description": "仅限当前学校，不授予平台目标审核或合作凭据访问权限", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P60", "key": "school.message_advertisement.read", "name": "消息尾部广告：查看", "group": "消息广告", "requires": [], "high_risk": false, "description": "查看本校广告配置、修订与审核记录，不授予来源路由或发送权限", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin"]}, {"id": "P61", "key": "school.message_advertisement.manage", "name": "消息尾部广告：管理", "group": "消息广告", "requires": ["school.message_advertisement.read"], "high_risk": false, "description": "管理本校广告草稿、提交、撤回和删除，不包含平台审核", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin"]}, {"id": "P62", "key": "operation.popup.read", "name": "查看首页运营弹窗", "group": "运营展示", "requires": [], "high_risk": false, "description": "查看首页运营弹窗（本校）", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P63", "key": "operation.popup.create", "name": "新增首页运营弹窗", "group": "运营展示", "requires": ["operation.popup.read"], "high_risk": false, "description": "新增首页运营弹窗（本校）", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P64", "key": "operation.popup.update", "name": "编辑首页运营弹窗", "group": "运营展示", "requires": ["operation.popup.read"], "high_risk": false, "description": "编辑首页运营弹窗（本校）", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P65", "key": "operation.popup.delete", "name": "删除首页运营弹窗", "group": "运营展示", "requires": ["operation.popup.read"], "high_risk": false, "description": "删除首页运营弹窗（本校）", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P66", "key": "operation.hot-ranking.read", "name": "查看本校热榜", "group": "运营展示", "requires": [], "high_risk": false, "description": "查看本校热榜（本校）", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P67", "key": "operation.hot-ranking.manage", "name": "管理本校热榜", "group": "运营展示", "requires": ["operation.hot-ranking.read"], "high_risk": false, "description": "管理本校热榜（本校）", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin", "operator"]}, {"id": "P68", "key": "content.direct_message.read", "name": "查阅私信正文", "group": "内容治理", "requires": [], "high_risk": true, "description": "按监管事由查阅本校普通私信正文", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin"]}, {"id": "P69", "key": "identity.verification.student.review", "name": "审核本校学生认证", "group": "学校与成员", "requires": [], "high_risk": true, "description": "查看待审学生证明和学号，通过或驳回本校学生认证", "default_by_role": {"admin": true, "operator": false}, "applicable_roles": ["admin"]}, {"id": "P70", "key": "identity.verification.merchant.review", "name": "审核本校商家认证", "group": "学校与成员", "requires": [], "high_risk": true, "description": "查看待审商家证件和填报信息，通过或驳回本校商家认证", "default_by_role": {"admin": false, "operator": false}, "applicable_roles": ["admin"]}]'::jsonb$$;

CREATE FUNCTION linjian_clear_account_verifications() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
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

CREATE FUNCTION linjian_file_history_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF OLD.ever_bound AND NOT NEW.ever_bound THEN
  RAISE EXCEPTION 'File binding history cannot be reset' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_file_protected(asset uuid) RETURNS boolean
    LANGUAGE sql
    AS $$
 SELECT EXISTS(SELECT 1 FROM file_asset_references WHERE asset_id=asset)
 OR EXISTS(SELECT 1 FROM file_asset_leases WHERE asset_id=asset AND expires_at>now())
$$;

CREATE FUNCTION linjian_file_protection_changed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='DELETE' THEN PERFORM linjian_refresh_file_gc(ARRAY[OLD.asset_id]); RETURN OLD; END IF;
 PERFORM linjian_refresh_file_gc(ARRAY[NEW.asset_id]); RETURN NEW;
END $$;

CREATE FUNCTION linjian_file_protection_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE asset uuid; f file_assets;
BEGIN
 asset := CASE WHEN TG_OP='DELETE' THEN OLD.asset_id ELSE NEW.asset_id END;
 IF TG_OP='UPDATE' AND NEW.asset_id<>OLD.asset_id THEN
  RAISE EXCEPTION 'Protection asset cannot change' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
 END IF;
 SELECT * INTO STRICT f FROM file_assets WHERE id=asset FOR UPDATE;
 IF TG_OP<>'DELETE' AND NEW.expires_at>now() THEN
  IF f.state<>'ready' THEN
   RAISE EXCEPTION 'File no longer available' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
  END IF;
  IF TG_TABLE_NAME='file_asset_leases' THEN
   IF f.owner_id<>NEW.owner_id OR f.purpose<>'post_image' THEN
    RAISE EXCEPTION 'Invalid draft lease' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
   END IF;
  ELSE
   IF f.school_id IS DISTINCT FROM NEW.school_id OR f.purpose<>'post_image' OR NOT EXISTS(
    SELECT 1 FROM posts p JOIN schools s ON s.id=p.school_id WHERE p.id=NEW.post_id AND p.school_id=NEW.school_id
     AND s.active AND p.audience='public' AND p.visibility='visible' AND p.audit_status='approved'
     AND EXISTS(SELECT 1 FROM post_images i WHERE i.post_id=p.id AND i.asset_id=asset)) THEN
    RAISE EXCEPTION 'Invalid media token' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
   END IF;
  END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_file_references() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v jsonb; ids uuid[] := '{}'; previous uuid[]; asset uuid; object uuid; scope uuid; expected text;
BEGIN
 v := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 object := coalesce((v->>'id')::uuid,(v->>'account_id')::uuid,'00000000-0000-0000-0000-000000000001'::uuid);
 SELECT coalesce(array_agg(asset_id),'{}') INTO previous FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object;

 scope := (v->>'school_id')::uuid;
 IF TG_OP='DELETE' OR (TG_TABLE_NAME='posts' AND v->>'visibility'='deleted')
  OR (TG_TABLE_NAME='cases' AND v->>'kind'='feedback' AND v->>'deleted_at' IS NOT NULL) THEN
  ids := '{}';
 ELSIF TG_TABLE_NAME='posts' THEN
  expected := 'post_image'; ids := linjian_post_image_ids(object);
 ELSIF TG_TABLE_NAME='forum_publication_snapshots' THEN
  expected := 'post_image';
  SELECT coalesce(array_agg(asset_id),'{}') INTO ids FROM publication_snapshot_images WHERE snapshot_id=object;
 ELSIF TG_TABLE_NAME='cases' THEN
  expected := 'feedback_evidence';
  SELECT coalesce(array_agg(DISTINCT split_part(x,'/',7)::uuid),'{}') INTO ids
   FROM jsonb_array_elements_text(coalesce(v->'images','[]')) x;
 ELSIF TG_TABLE_NAME='schools' THEN
  scope := object; expected := 'operation_artwork';
  ids := array_remove(ARRAY[(v->>'logo_asset_id')::uuid,(v->>'header_bg_asset_id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='miniapp_users' THEN
  expected := 'avatar'; ids := array_remove(ARRAY[(v->>'avatar_asset_id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='customer_config' THEN
  expected := 'operation_artwork';
  ids := array_remove(ARRAY[(v->>'business_asset_id')::uuid,(v->>'join_asset_id')::uuid,(v->>'service_asset_id')::uuid,(v->>'fallback_asset_id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='operation_resources' THEN
  expected := 'operation_artwork'; ids := array_remove(ARRAY[(v->'image_ref'->>'id')::uuid],NULL);
 ELSIF TG_TABLE_NAME='operation_resource_publications' THEN
  expected := 'operation_artwork'; ids := array_remove(ARRAY[(v->'snapshot'->'image_ref'->>'id')::uuid],NULL);
 END IF;
 PERFORM id FROM file_assets WHERE id=ANY(previous || ids) ORDER BY id FOR UPDATE;
 DELETE FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object AND NOT(asset_id=ANY(ids));
 FOR asset IN SELECT DISTINCT unnest(ids) ORDER BY 1 LOOP
  PERFORM 1 FROM file_assets WHERE id=asset AND purpose=expected AND state='ready'
   AND school_id IS NOT DISTINCT FROM scope AND ((NOT ever_bound AND expires_at>now()) OR asset=ANY(previous)
    OR EXISTS(SELECT 1 FROM file_asset_references r WHERE r.asset_id=asset)
    OR EXISTS(SELECT 1 FROM file_asset_leases l WHERE l.asset_id=asset AND l.expires_at>now()));
  IF NOT FOUND THEN RAISE EXCEPTION 'Invalid file asset binding' USING ERRCODE='23514', CONSTRAINT='file_asset_binding'; END IF;
  INSERT INTO file_asset_references VALUES(asset,TG_TABLE_NAME,object) ON CONFLICT DO NOTHING;
  UPDATE file_assets SET ever_bound=true,gc_after=NULL WHERE id=asset;
 END LOOP;
 PERFORM linjian_refresh_file_gc(previous || ids);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_guard_account_kind() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.account_kind IS DISTINCT FROM OLD.account_kind OR (OLD.account_kind='simulated' AND NEW.bound_school_id IS DISTINCT FROM OLD.bound_school_id) THEN
  RAISE EXCEPTION 'account kind and simulated school are immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_guard_account_lifecycle() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF OLD.lifecycle_state<>'active' AND
    (NEW.lifecycle_state='active' OR NEW.active OR NEW.password_hash IS NOT NULL OR NEW.platform_admin) THEN
  RAISE EXCEPTION 'cancelled account cannot be restored' USING ERRCODE='23514';
 END IF;
 IF OLD.lifecycle_state='cancelled' AND NEW.lifecycle_state<>'cancelled' THEN
  RAISE EXCEPTION 'cancelled account is terminal' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION linjian_media_grace_hours() RETURNS integer
    LANGUAGE plpgsql
    AS $$
DECLARE hours integer := coalesce(nullif(current_setting('linjian.media_orphan_grace_hours',true),''),'24')::integer;
BEGIN
 IF hours NOT BETWEEN 1 AND 168 THEN RAISE EXCEPTION 'Invalid media grace hours'; END IF;
 RETURN hours;
END $$;

CREATE FUNCTION linjian_miniapp_status(raw_status text, expires_at timestamp with time zone, checked_at timestamp with time zone) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
    SELECT CASE WHEN expires_at <= checked_at THEN 'normal' ELSE raw_status END
$$;

CREATE FUNCTION linjian_notify_verification_result() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    INSERT INTO notifications(id,account_id,scope,kind,object_id,created_at,payload)
    VALUES(gen_random_uuid(),NEW.account_id,'account','verification_result',NEW.id,NEW.closed_at,
        jsonb_build_object('version',1,'request_id',NEW.id,'status',NEW.status,
            'verification_kind',NEW.kind,'closed_at',NEW.closed_at));
    RETURN NEW;
END;
$$;

CREATE FUNCTION linjian_refresh_file_gc(assets uuid[]) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE asset uuid;
BEGIN
 FOR asset IN SELECT id FROM file_assets WHERE id=ANY(assets) ORDER BY id FOR UPDATE LOOP
  UPDATE file_assets SET gc_after=CASE WHEN linjian_file_protected(asset) THEN NULL
   ELSE coalesce(gc_after,now()+make_interval(hours=>linjian_media_grace_hours())) END
   WHERE id=asset AND state IN ('ready','uploading');
 END LOOP;
END $$;

CREATE FUNCTION linjian_registration_block_status(raw_status text, expires_at timestamp with time zone, checked_at timestamp with time zone) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    AS $$
    SELECT CASE WHEN raw_status = 'active' AND expires_at <= checked_at THEN 'expired' ELSE raw_status END
$$;

CREATE FUNCTION linjian_session_valid(s sessions) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
 SELECT s.expires_at>now()
 AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=s.account_id AND a.active AND a.lifecycle_state='active')
 AND CASE WHEN s.kind='admin_browser' THEN s.last_seen_at>now()-interval '30 minutes'
 ELSE EXISTS(SELECT 1 FROM miniapp_session_families f WHERE f.id=s.family_id AND f.account_id=s.account_id
 AND f.revoked_at IS NULL AND f.idle_expires_at>now() AND f.expires_at>now()) END
$$;

CREATE FUNCTION linjian_verification_badges(author uuid, school uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
    SELECT coalesce(jsonb_agg(q.kind ORDER BY q.kind DESC), '[]'::jsonb)
    FROM verification_qualifications q JOIN accounts a ON a.id=q.account_id
    JOIN miniapp_users u ON u.account_id=a.id
    WHERE q.account_id=author AND q.school_id=school AND a.bound_school_id=school
        AND q.expires_at>statement_timestamp() AND a.active AND a.lifecycle_state='active'
        AND linjian_miniapp_status(u.status,u.ban_expires_at,statement_timestamp())='normal';
$$;

CREATE FUNCTION protect_legal_document_revision() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    RAISE EXCEPTION 'legal document revisions are immutable';
END;
$$;

CREATE FUNCTION site_settings_logo_reference() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE old_assets uuid[] := '{}'; new_assets uuid[] := '{}'; object uuid; asset uuid;
BEGIN
 object := CASE WHEN TG_OP='DELETE' THEN OLD.id ELSE NEW.id END;
 IF TG_OP IN ('UPDATE','DELETE') THEN
  old_assets := array_remove(ARRAY[OLD.logo_asset_id,OLD.miniapp_login_background_asset_id],NULL);
 END IF;
 IF TG_OP IN ('INSERT','UPDATE') THEN
  new_assets := array_remove(ARRAY[NEW.logo_asset_id,NEW.miniapp_login_background_asset_id],NULL);
 END IF;
 PERFORM id FROM file_assets WHERE id=ANY(old_assets || new_assets) ORDER BY id FOR UPDATE;
 FOREACH asset IN ARRAY new_assets LOOP
  PERFORM 1 FROM file_assets f JOIN operational_media m ON m.id=f.id
   WHERE f.id=asset AND f.purpose='operation_artwork' AND f.state='ready'
   AND f.school_id IS NULL AND m.school_id IS NULL;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'Invalid site branding asset' USING ERRCODE='23514', CONSTRAINT='file_asset_binding';
  END IF;
  INSERT INTO file_asset_references(asset_id,object_type,object_id)
   VALUES(asset,'site_settings',object) ON CONFLICT DO NOTHING;
  UPDATE file_assets SET ever_bound=true,gc_after=NULL WHERE id=asset;
 END LOOP;
 DELETE FROM file_asset_references
  WHERE object_type='site_settings' AND object_id=object AND NOT (asset_id=ANY(new_assets));
 PERFORM linjian_refresh_file_gc(old_assets || new_assets);
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;

CREATE FUNCTION statistics_capture_registration() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 INSERT INTO statistics_registrations(account_id,registered_at,registration_school_id,school_assignment,time_quality)
 SELECT NEW.account_id,NEW.created_at,a.bound_school_id,CASE WHEN a.bound_school_id IS NULL THEN 'unassigned' ELSE 'known_school' END,'verified'
 FROM accounts a WHERE a.id=NEW.account_id AND a.account_kind='ordinary';
 RETURN NEW;
END $$;

CREATE VIEW verification_application_documents AS
 SELECT v.id,
    v.account_id,
    v.school_id,
    v.kind,
    v.submitted_at,
    effective.status,
    jsonb_build_object('id', v.id, 'school_id', v.school_id, 'school_name', s.name, 'account_id', v.account_id, 'applicant', COALESCE(u.nickname, a.display_name), 'kind', v.kind, 'status', effective.status, 'revision', v.revision, 'submitted_at', v.submitted_at, 'deadline', v.deadline, 'reason',
        CASE
            WHEN effective.timed_out THEN '审核超时'::text
            ELSE v.reason
        END, 'business', v.business, 'qualification_id', q.id, 'expires_at', q.expires_at, 'materials',
        CASE
            WHEN (effective.status = 'pending'::text) THEN COALESCE(( SELECT jsonb_agg(jsonb_build_object('id', m.id, 'purpose', m.purpose) ORDER BY m.id) AS jsonb_agg
               FROM verification_materials m
              WHERE ((m.application_id = v.id) AND m.ready)), '[]'::jsonb)
            ELSE '[]'::jsonb
        END) AS document
   FROM (((((verification_applications v
     JOIN accounts a ON ((a.id = v.account_id)))
     JOIN schools s ON ((s.id = v.school_id)))
     LEFT JOIN miniapp_users u ON ((u.account_id = v.account_id)))
     LEFT JOIN verification_qualifications q ON ((q.id = v.id)))
     CROSS JOIN LATERAL ( SELECT ((v.status = 'pending'::text) AND (v.deadline <= statement_timestamp())) AS timed_out,
                CASE
                    WHEN ((v.status = 'pending'::text) AND (v.deadline <= statement_timestamp())) THEN 'rejected'::text
                    ELSE v.status
                END AS status) effective);

CREATE TRIGGER account_kind_immutable BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION linjian_guard_account_kind();

CREATE TRIGGER account_lifecycle_terminal BEFORE UPDATE ON accounts FOR EACH ROW EXECUTE FUNCTION linjian_guard_account_lifecycle();

CREATE TRIGGER file_history_guard BEFORE UPDATE ON file_assets FOR EACH ROW EXECUTE FUNCTION linjian_file_history_guard();

CREATE TRIGGER file_lease_changed AFTER INSERT OR DELETE OR UPDATE ON file_asset_leases FOR EACH ROW EXECUTE FUNCTION linjian_file_protection_changed();

CREATE TRIGGER file_lease_guard BEFORE INSERT OR DELETE OR UPDATE ON file_asset_leases FOR EACH ROW EXECUTE FUNCTION linjian_file_protection_guard();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON miniapp_users FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON product_previews FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON schools FOR EACH ROW EXECUTE FUNCTION linjian_file_references();

CREATE TRIGGER forum_school_authorization_guard AFTER INSERT ON schools FOR EACH ROW EXECUTE FUNCTION forum_create_school_authorization_guard();

CREATE TRIGGER legal_document_revision_immutable BEFORE DELETE OR UPDATE ON legal_document_revisions FOR EACH ROW EXECUTE FUNCTION protect_legal_document_revision();

CREATE TRIGGER linjian_clear_account_verifications AFTER UPDATE OF bound_school_id, lifecycle_state ON accounts FOR EACH ROW EXECUTE FUNCTION linjian_clear_account_verifications();

CREATE TRIGGER linjian_notify_verification_result AFTER UPDATE OF status ON verification_applications FOR EACH ROW WHEN (((old.status = 'pending'::text) AND (new.status = ANY (ARRAY['approved'::text, 'rejected'::text])))) EXECUTE FUNCTION linjian_notify_verification_result();

CREATE TRIGGER site_settings_logo_reference AFTER INSERT OR DELETE OR UPDATE ON site_settings FOR EACH ROW EXECUTE FUNCTION site_settings_logo_reference();

CREATE TRIGGER statistics_registration AFTER INSERT ON miniapp_users FOR EACH ROW EXECUTE FUNCTION statistics_capture_registration();
