CREATE TABLE operation_resources (
    id uuid NOT NULL,
    school_id uuid,
    kind text NOT NULL,
    title text NOT NULL,
    content text DEFAULT ''::text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    revision bigint DEFAULT 1 NOT NULL,
    clicks bigint DEFAULT 0 NOT NULL,
    image_ref jsonb,
    action jsonb DEFAULT '{"kind": "none"}'::jsonb NOT NULL,
    popup_strategy text DEFAULT 'daily'::text NOT NULL,
    popup_interval_days integer DEFAULT 1 NOT NULL,
    views bigint DEFAULT 0 NOT NULL,
    deleted_at timestamp with time zone,
    subtitle text DEFAULT ''::text NOT NULL,
    badge text DEFAULT ''::text NOT NULL,
    featured boolean DEFAULT false NOT NULL,
    category_id uuid,
    cooperation_id uuid,
    target_version_id uuid,
    CONSTRAINT banner_target_boundary CHECK (((kind <> 'banner'::text) OR ((target_version_id IS NULL) AND (cooperation_id IS NULL)))),
    CONSTRAINT operation_action_boundary CHECK (COALESCE((((kind <> 'banner'::text) OR ((action ->> 'kind'::text) = ANY (ARRAY['none'::text, 'internal_page'::text]))) AND ((kind <> 'qrcode'::text) OR ((action ->> 'kind'::text) = 'none'::text)) AND ((kind <> 'shortcut'::text) OR ((action ->> 'kind'::text) = ANY (ARRAY['none'::text, 'internal_page'::text, 'target_channel'::text])))), false)),
    CONSTRAINT operation_resources_check CHECK (((ends_at IS NULL) OR (starts_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT operation_resources_kind_check CHECK ((kind = ANY (ARRAY['banner'::text, 'qrcode'::text, 'shortcut'::text]))),
    CONSTRAINT operation_resources_popup_interval_days_check CHECK (((popup_interval_days >= 1) AND (popup_interval_days <= 365))),
    CONSTRAINT operation_resources_popup_strategy_check CHECK ((popup_strategy = ANY (ARRAY['always'::text, 'daily'::text, 'interval'::text]))),
    CONSTRAINT operation_resources_views_check CHECK ((views >= 0)),
    CONSTRAINT shortcut_target_reference CHECK (COALESCE(((kind <> 'shortcut'::text) OR ((((action ->> 'kind'::text) = 'target_channel'::text) AND (target_version_id IS NOT NULL) AND ((target_version_id)::text = (action ->> 'version_id'::text))) OR (((action ->> 'kind'::text) = ANY (ARRAY['none'::text, 'internal_page'::text])) AND (target_version_id IS NULL)))), false)),
    CONSTRAINT operation_resources_pkey PRIMARY KEY (id)
);

CREATE TABLE operation_resource_publications (
    id uuid NOT NULL,
    resource_id uuid NOT NULL,
    school_id uuid,
    actor_id uuid NOT NULL,
    snapshot jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT operation_resource_publications_pkey PRIMARY KEY (id)
);

ALTER TABLE ONLY operation_resource_publications
    ADD CONSTRAINT operation_resource_publications_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES accounts(id) DEFERRABLE;

ALTER TABLE ONLY operation_resource_publications
    ADD CONSTRAINT operation_resource_publications_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id) DEFERRABLE;

ALTER TABLE ONLY operation_resource_publications
    ADD CONSTRAINT operation_resource_publications_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT operation_resources_category_id_fkey FOREIGN KEY (category_id) REFERENCES operation_service_categories(id);

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT operation_resources_cooperation_id_fkey FOREIGN KEY (cooperation_id) REFERENCES operation_cooperations(id);

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT operation_resources_school_id_fkey FOREIGN KEY (school_id) REFERENCES schools(id) DEFERRABLE;

ALTER TABLE ONLY operation_resources
    ADD CONSTRAINT operation_resources_target_version_id_fkey FOREIGN KEY (target_version_id) REFERENCES operation_target_versions(id);

ALTER TABLE operation_metric_events DROP CONSTRAINT banner_metric_events_resource_id_fkey;
ALTER TABLE ONLY operation_metric_events
    ADD CONSTRAINT banner_metric_events_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id) DEFERRABLE;

ALTER TABLE operation_daily_metrics DROP CONSTRAINT operation_daily_metrics_resource_id_fkey;
ALTER TABLE ONLY operation_daily_metrics
    ADD CONSTRAINT operation_daily_metrics_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id);

ALTER TABLE school_shortcut_overrides DROP CONSTRAINT school_shortcut_overrides_resource_id_fkey;
ALTER TABLE ONLY school_shortcut_overrides
    ADD CONSTRAINT school_shortcut_overrides_resource_id_fkey FOREIGN KEY (resource_id) REFERENCES operation_resources(id);

ALTER TABLE operation_resources ADD CONSTRAINT operation_internal_page
 CHECK (coalesce(action->>'kind'<>'internal_page' OR action->>'page' IN ('feed','post'), false));
CREATE INDEX operation_resources_scope ON operation_resources(school_id,kind,sort_order DESC,id) WHERE deleted_at IS NULL;

DROP TABLE resource_publications;
DROP TABLE school_resources;

CREATE OR REPLACE FUNCTION linjian_file_references() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE v jsonb; ids uuid[] := '{}'; previous uuid[]; asset uuid; object uuid; scope uuid; expected text;
BEGIN
 v := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 object := coalesce((v->>'id')::uuid,(v->>'account_id')::uuid,'00000000-0000-0000-0000-000000000001'::uuid);
 SELECT coalesce(array_agg(asset_id),'{}') INTO previous FROM file_asset_references WHERE object_type=TG_TABLE_NAME AND object_id=object;

 scope := (v->>'school_id')::uuid;
 IF TG_OP='DELETE' OR (TG_TABLE_NAME='posts' AND v->>'visibility'='deleted') THEN
  ids := '{}';
 ELSIF TG_TABLE_NAME='posts' THEN
  expected := 'post_image'; ids := linjian_post_image_ids(object);
 ELSIF TG_TABLE_NAME='forum_publication_snapshots' THEN
  expected := 'post_image';
  SELECT coalesce(array_agg(asset_id),'{}') INTO ids FROM publication_snapshot_images WHERE snapshot_id=object;
 ELSIF TG_TABLE_NAME='cases' THEN
  expected := CASE WHEN TG_TABLE_NAME='cases' THEN 'feedback_evidence' ELSE 'post_image' END;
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


CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON operation_resources
 FOR EACH ROW EXECUTE FUNCTION linjian_file_references();
CREATE TRIGGER file_references AFTER INSERT OR DELETE OR UPDATE ON operation_resource_publications
 FOR EACH ROW EXECUTE FUNCTION linjian_file_references();
CREATE TRIGGER operation_resource_publications_immutable BEFORE DELETE OR UPDATE ON operation_resource_publications
 FOR EACH ROW EXECUTE FUNCTION forum_events_immutable();

CREATE OR REPLACE FUNCTION forum_permission_catalog() RETURNS jsonb
 LANGUAGE sql IMMUTABLE AS $$
 SELECT '[{"id":"P01","key":"content.post.read","name":"查看帖子","description":"管理列表、筛选、详情、待审/隐藏内容、审核记录及授权附件；推荐记录只读，不含重试/终止 Outbox","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P02","key":"content.post.review","name":"审核帖子","description":"通过、驳回帖子；不含修改正文或上下架","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.post.read"],"high_risk":false},{"id":"P03","key":"content.post.edit","name":"编辑帖子","description":"修改已有本校帖子的正文、标题、图片与标签；不含平台代发/导入","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.post.read"],"high_risk":false},{"id":"P04","key":"content.post.visibility","name":"帖子上架/下架","description":"改变帖子展示状态；不替代审核，不包含删除","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.post.read"],"high_risk":false},{"id":"P05","key":"content.post.pin","name":"帖子置顶与排序","description":"置顶、取消置顶及帖子管理排序","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.post.read"],"high_risk":false},{"id":"P06","key":"content.post.delete","name":"删除帖子","description":"删除已有帖子；不授予恢复或清库能力","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.post.read"],"high_risk":true},{"id":"P07","key":"post.recommend","name":"推荐/重推帖子","description":"允许预览并提交帖子推荐；帖子仍需满足发布要求、操作频率限制和接收方配置要求，系统会检查重复提交","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["content.post.read"],"high_risk":true},{"id":"P08","key":"content.comment.read","name":"查看评论","description":"评论管理列表、筛选、正文、审核记录及所属帖子最小上下文","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P09","key":"content.comment.review","name":"审核评论","description":"通过、驳回评论","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.comment.read"],"high_risk":false},{"id":"P10","key":"content.comment.visibility","name":"评论显示/隐藏","description":"隐藏、恢复展示；不等于审核或删除","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.comment.read"],"high_risk":false},{"id":"P11","key":"content.comment.delete","name":"删除评论","description":"管理员删除本校评论；运营获授权也可执行；不影响社区删除本人评论规则","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.comment.read"],"high_risk":true},{"id":"P12","key":"content.case.read","name":"查看举报与反馈工单","description":"case 列表、详情、联系信息及证据；不附赠目标帖子完整管理读取","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P13","key":"content.case.resolve","name":"处理举报与反馈工单","description":"resolved/dismissed 与处理说明；不包含删除工单、直接删帖或封禁","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.case.read"],"high_risk":false},{"id":"P14","key":"operation.qrcode.read","name":"查看群二维码","description":"本校二维码列表、详情和管理图片","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P15","key":"operation.qrcode.create","name":"新增群二维码","description":"新建本校二维码，含该业务必需上传；不含平台默认二维码","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.qrcode.read"],"high_risk":false},{"id":"P16","key":"operation.qrcode.update","name":"编辑群二维码","description":"修改、启停、展示时机与排序字段","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.qrcode.read"],"high_risk":false},{"id":"P17","key":"operation.qrcode.delete","name":"删除群二维码","description":"删除本校二维码","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.qrcode.read"],"high_risk":true},{"id":"P18","key":"operation.banner.read","name":"查看首页广告位","description":"本校广告列表、详情、图片和已有曝光/点击汇总","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P19","key":"operation.banner.create","name":"新增首页广告位","description":"新建本校广告和必需上传；只可选择本校已发布可见帖作为落地目标","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.banner.read"],"high_risk":false},{"id":"P20","key":"operation.banner.update","name":"编辑首页广告位","description":"修改、启停、投放时间和排序字段","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.banner.read"],"high_risk":false},{"id":"P21","key":"operation.banner.delete","name":"删除首页广告位","description":"删除本校广告","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.banner.read"],"high_risk":true},{"id":"P22","key":"operation.feedback.read","name":"查看投诉反馈","description":"运营投诉列表、详情及授权图片；与 case 工单区分","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P23","key":"operation.feedback.delete","name":"删除投诉反馈","description":"删除运营投诉记录；不提供 case 删除或用户封禁","group":"运营展示","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.feedback.read"],"high_risk":true},{"id":"P26","key":"school.home_menu.read","name":"查看首页菜单/话题","description":"标签菜单、筛选项及现有配置读取","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P27","key":"school.home_menu.write","name":"新增/编辑首页菜单","description":"标签名称、展示状态、启用状态；不包含删除、批量排序或导入","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.home_menu.read"],"high_risk":false},{"id":"P28","key":"school.home_menu.delete","name":"删除首页菜单项","description":"删除本校菜单标签","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.home_menu.read"],"high_risk":true},{"id":"P29","key":"school.home_menu.reorder","name":"调整首页菜单顺序","description":"现有菜单排序提交","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.home_menu.read"],"high_risk":false},{"id":"P30","key":"school.home_menu.settings.update","name":"修改首页菜单设置","description":"菜单模块现有独立设置，不等于学校审核策略","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.home_menu.read"],"high_risk":false},{"id":"P31","key":"school.home_menu.import","name":"导入首页菜单","description":"本项目现有导入预览及确认；不连接 wxrobot 数据库或服务","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.home_menu.read","school.home_menu.write"],"high_risk":false},{"id":"P32","key":"school.blocked_word.read","name":"查看屏蔽词","description":"本校词库及对本校生效的平台规则只读","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P33","key":"school.blocked_word.write","name":"新增/编辑屏蔽词","description":"本校词条、备注、启停；不改变平台词库","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.blocked_word.read"],"high_risk":false},{"id":"P34","key":"school.blocked_word.delete","name":"删除屏蔽词","description":"删除本校词条","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.blocked_word.read"],"high_risk":true},{"id":"P35","key":"school.blocked_word.reorder","name":"调整屏蔽词顺序","description":"本校现有排序流程","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.blocked_word.read"],"high_risk":false},{"id":"P36","key":"school.blocked_word.import","name":"导入屏蔽词","description":"词库导入预览与确认","group":"菜单与屏蔽词","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.blocked_word.read","school.blocked_word.write"],"high_risk":false},{"id":"P37","key":"school.profile.read","name":"查看学校后台资料","description":"本校后台资料；公开目录另走公开/社区规则","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P38","key":"school.profile.update","name":"修改学校展示资料","description":"学校名称、地区、图标、主题等学校可改字段；不含创建、启停、删除学校","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.profile.read"],"high_risk":false},{"id":"P39","key":"school.review_settings.update","name":"修改帖子/评论审核策略","description":"手动/自动审核设置，字段白名单严格分离","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.profile.read"],"high_risk":true},{"id":"P40","key":"school.user.read","name":"查看本校用户","description":"用户列表、详情、已有状态历史和授权头像；不包含平台范围搜索","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P41","key":"school.user.status.update","name":"封禁/解封本校用户","description":"本校用户状态修改；不含手机号纠正、学校纠正、后台账号启停","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["school.user.read"],"high_risk":true},{"id":"P42","key":"school.member.read","name":"查看本校后台成员与权限","description":"本校后台成员及业务权限，不含全局候选账号、密码和跨校授权","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":[],"high_risk":false},{"id":"P43","key":"school.member.recommendation.assign","name":"为运营配置推荐权限","description":"本校管理员的受限推荐授权，不能改其他权限或给本人授权","group":"学校与管理","applicable_roles":["admin"],"default_by_role":{"admin":true,"operator":false},"requires":["school.member.read","post.recommend"],"high_risk":true},{"id":"P44","key":"statistics.school.read","name":"查看本校业务统计","description":"查看本校统计和已生成且有权查看的报告；不包含全站汇总或跨校比较","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P45","key":"statistics.school.export","name":"导出本校业务统计","description":"将已生成的本校统计报告导出为 CSV，下载时会再次检查查看和导出权限","group":"学校与管理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["statistics.school.read"],"high_risk":false},{"id":"P46","key":"content.simulation.manage","name":"管理仿真发帖","description":"学校管理员及运营发布和管理仿真帖子、模拟作者与批次；不含审核或来源推送","group":"内容治理","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":["content.post.read"],"high_risk":true},{"id":"P47","key":"operation.shortcut.read","name":"服务入口：查看","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P48","key":"operation.shortcut.create","name":"服务入口：创建","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.shortcut.read"],"high_risk":false},{"id":"P49","key":"operation.shortcut.update","name":"服务入口：更新","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.shortcut.read"],"high_risk":false},{"id":"P50","key":"operation.shortcut.delete","name":"服务入口：删除","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.shortcut.read"],"high_risk":false},{"id":"P51","key":"operation.shortcut.preview","name":"服务入口：预览","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.shortcut.read"],"high_risk":false},{"id":"P52","key":"operation.category.read","name":"服务分类：查看","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P53","key":"operation.category.create","name":"服务分类：创建","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.category.read"],"high_risk":false},{"id":"P54","key":"operation.category.update","name":"服务分类：更新","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.category.read"],"high_risk":false},{"id":"P55","key":"operation.category.delete","name":"服务分类：删除","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.category.read"],"high_risk":false},{"id":"P56","key":"operation.report.read","name":"运营报表：查看","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":true},"requires":[],"high_risk":false},{"id":"P57","key":"operation.report.export","name":"运营报表：导出","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":false,"operator":false},"requires":["operation.report.read"],"high_risk":true},{"id":"P58","key":"operation.marketing.read","name":"官方营销：查看","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":[],"high_risk":false},{"id":"P59","key":"operation.marketing.update","name":"官方营销：更新","description":"仅限当前学校，不授予平台目标审核或合作凭据访问权限","group":"服务运营","applicable_roles":["admin","operator"],"default_by_role":{"admin":true,"operator":false},"requires":["operation.marketing.read"],"high_risk":false},{"id":"P60","key":"school.message_advertisement.read","name":"消息尾部广告：查看","description":"查看本校广告配置、修订与审核记录，不授予来源路由或发送权限","group":"消息广告","applicable_roles":["admin"],"default_by_role":{"admin":true,"operator":false},"requires":[],"high_risk":false},{"id":"P61","key":"school.message_advertisement.manage","name":"消息尾部广告：管理","description":"管理本校广告草稿、提交、撤回和删除，不包含平台审核","group":"消息广告","applicable_roles":["admin"],"default_by_role":{"admin":true,"operator":false},"requires":["school.message_advertisement.read"],"high_risk":false}]'::jsonb
$$;
