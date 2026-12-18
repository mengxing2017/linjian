// Static help URLs contain no business identifiers or credentials.
export const pageHelp: Record<string, string> = {
  'official-direct-messages': 'direct-messages',
  'direct-message-settings': 'direct-messages',
  'direct-message-moderation': 'direct-messages',
  'legal-documents': 'legal-documents-onboarding',
  'message-advertisements': 'message-advertisements',
  'message-advertisement-reviews': 'message-advertisements',
  'source-connections': 'source-access#connection',
  'source-bindings': 'source-access#routing',

  'source-outbox': 'operator/source-outbox',
  posts: 'operator/moderation',
  statistics: 'business-statistics',
  'statistics-content': 'business-statistics',
  'statistics-registration': 'business-statistics',
  'statistics-activity': 'business-statistics',
  'statistics-schools': 'business-statistics',
  'home-menu': 'operator/moderation#display-resources',
  cases: 'operator/moderation',
  'group-qrcodes': 'operator/moderation#display-resources',
  'home-entry-config': 'operations#home-entries',
  'home-banners': 'operator/moderation#display-resources',
  'hot-ranking': 'hot-ranking#recommendations',
  'hot-ranking-settings': 'hot-ranking#settings',
  'home-shortcuts': 'operation-services',
  'operation-reports': 'operation-services',
  'customer-config': 'operator/moderation#display-resources',
  feedback: 'operator/moderation',
  'blocked-words': 'blocked-words#school-scope',
  'platform-blocked-words': 'blocked-words#platform-scope',
  'miniapp-users': 'miniapp-users#user-management',
  'miniapp-account-governance': 'miniapp-users#account-governance',
  'school-changes': 'miniapp-school-changes',
  verifications: 'verifications',
  members: 'member-permissions',
  settings: 'school-admin/settings-and-members',
  audit: 'platform-admin/audit-and-resources#audit',
  schools: 'platform-admin/accounts-and-schools',
  accounts: 'platform-admin/accounts-and-schools',
  administrators: 'platform-admin/accounts-and-schools',
  'site-settings': 'platform-admin/site-settings',
  'miniapp-registration-settings': 'miniapp-users#registration-nickname',
}
export const helpHref = (active: string) =>
  pageHelp[active] ? `/docs/guide/${pageHelp[active]}` : '/docs/guide/'

export const contextualHelp: Readonly<Partial<Record<string, readonly { title: string; text: string }[]>>> = {
  'home-banners': [
    { title: '本校广告名额', text: '每校最多 9 条。隐藏、未开始和已到期但未删除的记录均占名额。学校管理员和操作员须获平台授权后才能管理本校广告。' },
    { title: '平台默认广告', text: '平台默认广告独立管理；首页优先展示本校广告，不足时由平台补充，总计最多 9 条。平台默认统计为平台累计。' },
  ],
  'group-qrcodes': [{ title: '平台默认范围', text: '平台默认配置面向所有学校，学校页面只读；统计为平台累计。' }],
  'home-shortcuts': [{ title: '启用与停用', text: '使用入口所属工作台列表中的启用状态开关。学校工作台的服务分类标签供各学校共用。' }],
  'customer-config': [{ title: '入口范围', text: '配置用于小程序“我的”和“个人信息”的平台客服、我要加盟、商务合作。加盟仅为联系咨询；隐藏联系入口不影响投诉反馈和资料编辑。' }],
  'operation-reports': [{ title: '统计归属', text: '按访问发生时的学校记账；同一平台横幅可分别计入不同学校。' }],
  'school-changes': [
    { title: '核验范围', text: '仅核验申请人与目标学校的在读或新生关系，不是全平台实名认证。' },
    { title: '审核规则', text: '不得审核本人申请。超过截止时间未完成审核的申请由系统自动驳回。' },
    { title: '材料用途', text: '证明材料仅用于本次换校核验，审核结论不应复制证件个人信息。' },
  ],
  'message-advertisement-reviews': [
    { title: '核对全文', text: '打开详情核对候选全文与当前文案，不只看列表摘要。修订变化时应重新加载并核对。' },
    { title: '审核影响', text: '审核不修改帖子，也不补发历史消息。' },
  ],
  'message-advertisements': [
    { title: '采用范围', text: '已通过的文案追加到本校后续新冻结的来源推送消息末尾，不改写原帖。' },
    { title: '提交审核', text: '新增或修改先保存草稿，再提交平台审核。待审期间继续使用已通过的文案；可在「修订与审核」查看结果。时间均为北京时间。' },
  ],
  'miniapp-users': [
    { title: '管理对象', text: '这里管理小程序用户，不是后台管理员账号。' },
    { title: '治理范围', text: '账号封禁、微信注册禁令和会话是不同的管理对象。执行操作前请核对账号、学校和确认框中的影响范围。' },
  ],
  'blocked-words': [
    { title: '本校生效范围', text: '本校启用词条与平台启用词条共同生效，命中时不能发布。本校配置不能覆盖平台规则。' },
    { title: '查看平台规则', text: '在范围筛选中可切换到平台词条；学校页面只读展示平台词条。' },
  ],
  'platform-blocked-words': [
    { title: '平台生效范围', text: '启用的词条对所有学校生效，命中时不能发布。学校不能覆盖平台规则。' },
    { title: '导入', text: '按模板填写文件。先核对预检结果，通过后才能确认导入。' },
  ],
  members: [
    { title: '管理对象', text: '本页管理后台职责与学校业务权限；小程序用户应在用户管理中维护。' },
    { title: '权限覆盖', text: '角色提供默认权限，符合条件的成员可单独配置。平台身份不受学校覆盖限制。' },
  ],
  'source-connections': [
    { title: '部署配置', text: 'WeKeeper 地址和调用方凭据由部署配置统一管理；此处不录入或显示签名密钥。' },
    { title: '验证连接', text: '部署完成后在本页验证连接，再到学校消息路由配置各校路由。' },
  ],
  'source-bindings': [
    { title: '学校与路由', text: '每校维护一条消息路由，共用部署配置中的 WeKeeper 连接；路由 ID 必须是分配给本校的值。' },
    { title: '推送范围', text: '路由用于来源事件推送，不配置发送设备，不创建发送任务或发送授权。' },
  ],
  'official-direct-messages': [
    { title: '联系范围', text: '管理号仅支持官方一对一纯文字私信，不支持群发、附件或读取普通用户私聊。' },
    { title: '首次联系与审计', text: '首次联系需填写事由和内部依据；详情读取、发送和授权均留审计。' },
  ],
  'legal-documents': [
    { title: '展示范围', text: '协议与政策由平台统一配置，可公开阅读；未配置条目在用户端隐藏。' },
    { title: '保存与修订', text: '可先预览正文；保存立即生效，清空会撤下入口，历史修订仍保留。' },
  ],
  'miniapp-registration-settings': [
    { title: '占位昵称', text: '用户确认协议时，系统用前缀和随机九位数字为新建的未完成账号生成内部占位昵称；正式完成注册时填写昵称。' },
    { title: '修改范围', text: '保存只影响之后生成的占位昵称，不修改现有用户资料。' },
  ],
}
