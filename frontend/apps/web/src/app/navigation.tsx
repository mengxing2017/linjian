import type { ReactNode } from 'react'
import {
  AlertOutlined,
  SwapOutlined,
  ApartmentOutlined,
  ApiOutlined,
  AuditOutlined,
  BankOutlined,
  BarChartOutlined,
  BranchesOutlined,
  CommentOutlined,
  CustomerServiceOutlined,
  DashboardOutlined,
  FileSearchOutlined,
  FormOutlined,
  ReadOutlined,
  GlobalOutlined,
  IdcardOutlined,
  InfoCircleOutlined,
  LineChartOutlined,
  QrcodeOutlined,
  SafetyCertificateOutlined,
  SendOutlined,
  SettingOutlined,
  SlidersOutlined,
  StopOutlined,
  TagsOutlined,
  TeamOutlined,
  UserAddOutlined,
  UsergroupAddOutlined,
  CompassOutlined,
  FundOutlined,
  MessageOutlined,
  PictureOutlined,
  FileProtectOutlined,
} from '@ant-design/icons'

export type NavigationDomain = 'statistics' | 'forum' | 'operations' | 'school' | 'source' | 'administration'
export const navigationDomains = [
  { key: 'statistics', label: '数据统计' },
  { key: 'forum', label: '论坛管理' },
  { key: 'operations', label: '运营中心' },
  { key: 'school', label: '学校管理' },
  { key: 'source', label: '来源推送' },
  { key: 'administration', label: '系统管理' },
] as const
export interface NavigationItem {
  key: string
  label: string
  description: string
  domain: NavigationDomain
  scope: 'school' | 'global' | 'selectable'
  capability: 'school.operate' | 'school.read' | 'school.admin' | 'global.manage' | 'resources.read'
  icon: ReactNode
  hidden?: boolean
}
export const navigation: NavigationItem[] = [
  { key: 'official-direct-messages', label: '管理号私信', description: '授权管理号单聊与最小举报证据审核。', domain: 'administration', scope: 'global', capability: 'global.manage', icon: <MessageOutlined /> },
  { key: 'direct-message-settings', label: '私信设置', description: '管理全站私信开关及平台查阅授权。', domain: 'administration', scope: 'global', capability: 'global.manage', icon: <MessageOutlined /> },
  { key: 'statistics', label: '统计概览', description: '查看所选范围的核心指标。', domain: 'statistics', scope: 'selectable', capability: 'resources.read', icon: <DashboardOutlined /> },
  { key: 'statistics-content', label: '内容统计', description: '查看帖子、评论与内容参与趋势。', domain: 'statistics', scope: 'selectable', capability: 'resources.read', icon: <BarChartOutlined /> },
  { key: 'statistics-registration', label: '注册统计', description: '查看新增与累计注册趋势。', domain: 'statistics', scope: 'selectable', capability: 'resources.read', icon: <UserAddOutlined /> },
  { key: 'statistics-activity', label: '活跃统计', description: '查看注册人员访问与参与趋势。', domain: 'statistics', scope: 'selectable', capability: 'resources.read', icon: <LineChartOutlined /> },
  { key: 'statistics-schools', label: '学校对比', description: '按学校对比统计指标。', domain: 'statistics', scope: 'global', capability: 'global.manage', icon: <ApartmentOutlined /> },


  {
    key: 'posts',
    icon: <FileSearchOutlined />,
    label: '内容管理',
    description: '管理帖子与评论，维护校园内容展示。',
    domain: 'forum',
    scope: 'school',
    capability: 'school.read',
  },
  { key: 'home-menu', icon: <TagsOutlined />, label: '首页菜单/标签', description: '管理首页菜单与发布候选标签。', domain: 'forum', scope: 'school', capability: 'school.read' },
  {
    key: 'cases',
    icon: <AlertOutlined />,
    label: '举报管理',
    description: '处理用户举报，保留处置记录。',
    domain: 'forum',
    scope: 'school',
    capability: 'school.read',
  },
  { key: 'blocked-words', icon: <StopOutlined />, label: '学校屏蔽词管理', description: '维护本校屏蔽词，查看对本校生效的平台规则。', domain: 'forum', scope: 'school', capability: 'school.read' },
  { key: 'platform-blocked-words', icon: <GlobalOutlined />, label: '平台屏蔽词管理', description: '管理所有学校共用的屏蔽词。', domain: 'forum', scope: 'global', capability: 'global.manage' },
  { key: 'direct-message-moderation', label: '私信监管', description: '按会话和监管事由查阅私信。', domain: 'forum', scope: 'selectable', capability: 'school.admin', icon: <MessageOutlined /> },
  { key: 'group-qrcodes', label: '首页运营弹窗', description: '管理公告、海报及二维码弹窗。', domain: 'operations', scope: 'selectable', capability: 'resources.read', icon: <QrcodeOutlined /> },
  { key: 'home-entry-config', label: '首页快捷入口', description: '管理小程序首页单行快捷入口。', domain: 'operations', scope: 'school', capability: 'global.manage', icon: <CompassOutlined /> },
  { key: 'home-banners', label: '首页广告位', description: '管理首页广告及曝光点击统计。', domain: 'operations', scope: 'selectable', capability: 'resources.read', icon: <PictureOutlined /> },
  { key: 'hot-ranking', label: '热榜推荐', description: '管理本校周榜和月榜的限时推荐。', domain: 'operations', scope: 'school', capability: 'resources.read', icon: <FundOutlined /> },
  { key: 'hot-ranking-settings', label: '热榜设置', description: '配置周榜、月榜及首页默认榜。', domain: 'operations', scope: 'school', capability: 'resources.read', icon: <SlidersOutlined /> },
  { key: 'home-shortcuts', label: '服务入口', description: '首页宫格、更多服务及学校覆盖。', domain: 'operations', scope: 'selectable', capability: 'resources.read', icon: <CompassOutlined /> },
  { key: 'operation-reports', label: '运营效果', description: '曝光、访问阶段及渠道效果报表。', domain: 'operations', scope: 'selectable', capability: 'resources.read', icon: <FundOutlined /> },
  { key: 'message-advertisements', label: '本校消息广告', description: '维护本校消息末尾文案，新增及修改须平台审核。', domain: 'school', scope: 'school', capability: 'school.admin', icon: <MessageOutlined /> },
  { key: 'message-advertisement-reviews', label: '学校广告审核', description: '平台审核学校消息尾部广告与强制下架。', domain: 'school', scope: 'global', capability: 'global.manage', icon: <FileProtectOutlined /> },
  { key: 'customer-config', label: '客户配置', description: '配置平台合作、加盟与客服二维码。', domain: 'operations', scope: 'global', capability: 'global.manage', icon: <CustomerServiceOutlined /> },
  { key: 'feedback', label: '投诉反馈', description: '查询与删除用户投诉反馈。', domain: 'operations', scope: 'school', capability: 'school.read', icon: <CommentOutlined /> },
  {
    key: 'schools',
    icon: <BankOutlined />,
    label: '学校管理',
    description: '查看列表，创建并进入设置或成员管理。',
    domain: 'school',
    scope: 'global',
    capability: 'global.manage',
  },
  {
    key: 'miniapp-users', icon: <TeamOutlined />, label: '用户管理',
    description: '管理微信小程序注册用户的资料、所属学校及正常或封禁状态。',
    domain: 'school', scope: 'school', capability: 'school.read',
  },
  { key: 'school-changes', icon: <SwapOutlined />, label: '换校审核', description: '核验目标学校学生关系并审核换校申请。', domain: 'school', scope: 'global', capability: 'global.manage' },
  { key: 'verifications', icon: <IdcardOutlined />, label: '身份认证审核', description: '审核获授权的学生或商家认证申请。', domain: 'school', scope: 'selectable', capability: 'school.admin' },
  {
    key: 'members',
    icon: <UsergroupAddOutlined />,
    label: '学校成员与权限',
    description: '管理本校后台成员的角色及业务权限。',
    domain: 'school',
    scope: 'school',
    capability: 'school.admin',
  },
  {
    key: 'settings',
    icon: <SettingOutlined />,
    label: '学校资料',
    description: '维护学校信息、图标、主题与审核规则。',
    domain: 'school',
    scope: 'school',
    capability: 'school.admin',
  },
  {
    key: 'source-connections',
    label: 'WeKeeper 连接',
    description: '配置来源凭据和协议连接。',
    domain: 'source',
    scope: 'global',
    capability: 'global.manage',
    icon: <ApiOutlined />,
  },
  {
    key: 'source-bindings',
    label: '学校消息路由',
    description: '维护本校唯一消息路由，统一使用全局 WeKeeper 配置。',
    domain: 'source',
    scope: 'school',
    capability: 'global.manage',
    icon: <BranchesOutlined />,
  },
  {
    key: 'source-outbox',
    icon: <SendOutlined />,
    label: '来源发件记录',
    description: '查看论坛推送与收件结果，重试失败事件。',
    domain: 'source',
    scope: 'school',
    capability: 'global.manage',
  },
  {
    key: 'administrators',
    icon: <SafetyCertificateOutlined />,
    label: '平台管理员',
    description: '查看平台管理员身份与状态，管理登录密码。',
    domain: 'administration',
    scope: 'global',
    capability: 'global.manage',
  },
  {
    key: 'accounts',
    icon: <IdcardOutlined />,
    label: '后台账号',
    description: '管理可登录论坛管理后台的普通账号、登录状态与学校授权。',
    domain: 'administration',
    scope: 'global',
    capability: 'global.manage',
  },
  {
    key: 'site-settings',
    icon: <InfoCircleOutlined />,
    label: '站点设置',
    description: '维护全平台网站名称、备案与版权信息。',
    domain: 'administration',
    scope: 'global',
    capability: 'global.manage',
  },
  { key: 'legal-documents', icon: <ReadOutlined />, label: '协议与政策', description: '维护平台用户协议、隐私政策及修订历史。', domain: 'administration', scope: 'global', capability: 'global.manage' },
  {
    key: 'miniapp-registration-settings',
    icon: <FormOutlined />,
    label: '注册昵称',
    description: '管理新注册小程序用户的默认昵称前缀。',
    domain: 'administration',
    scope: 'global',
    capability: 'global.manage',
  },
  {
    key: 'miniapp-account-governance',
    icon: <SafetyCertificateOutlined />,
    label: '小程序账号治理',
    description: '查看微信注册禁令与注销清理复核。',
    domain: 'administration',
    scope: 'global',
    capability: 'global.manage',
  },
  {
    key: 'audit',
    icon: <AuditOutlined />,
    label: '操作审计',
    description: '追踪学校内的关键操作与变更记录。',
    domain: 'administration',
    scope: 'school',
    capability: 'global.manage',
  },
]

const navigationPermissions: Record<string, readonly string[]> = {
  posts: ['content.post.read', 'content.comment.read'],
  'direct-message-moderation': ['content.direct_message.read'],
  'home-menu': ['school.home_menu.read'], cases: ['content.case.read'],
  'blocked-words': ['school.blocked_word.read'], 'group-qrcodes': ['operation.popup.read', 'operation.qrcode.read'],
  'home-banners': ['operation.banner.read'], feedback: ['operation.feedback.read'],
  'hot-ranking': ['operation.hot-ranking.read'], 'hot-ranking-settings': ['operation.hot-ranking.read'],
  'operation-reports': ['operation.report.read'],
  'message-advertisements': ['school.message_advertisement.read'],
  'miniapp-users': ['school.user.read'],
  verifications: ['identity.verification.student.review', 'identity.verification.merchant.review'],
  settings: ['school.profile.read'],
  statistics: ['statistics.school.read'], 'statistics-content': ['statistics.school.read'],
  'statistics-registration': ['statistics.school.read'], 'statistics-activity': ['statistics.school.read'],
}
export function canNavigate(item: NavigationItem, platformAdmin: boolean, schoolRole?: string, permissions: readonly string[] = []): boolean {
  if (platformAdmin) return true
  if (!schoolRole || item.scope === 'global' || item.capability === 'global.manage') return false
  if (item.key === 'members') return schoolRole === 'admin' || schoolRole === 'operator'
  if (item.capability === 'school.admin' && schoolRole !== 'admin') return false
  return (navigationPermissions[item.key] ?? []).some(key => permissions.includes(key))
}
export function visibleNavigationKeys(platformAdmin: boolean, schoolRole?: string, permissions: readonly string[] = []) {
  return navigation.filter(item => canNavigate(item, platformAdmin, schoolRole, permissions)).map(item => item.key)
}
