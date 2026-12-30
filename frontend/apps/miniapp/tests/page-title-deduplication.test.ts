import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { parse } from 'vue/compiler-sfc'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { formatBusinessDateTime } from '../src/pages/user/features/shared/business-date'

afterEach(() => vi.unstubAllGlobals())

const blank = defineComponent({ setup: () => () => h('view') })
const shell = defineComponent({ setup: (_, { slots }) => () => h('view', slots.default?.()) })
const legalTitles = { user_agreement: '用户协议', privacy_policy: '隐私政策' }
const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
const config = JSON.parse(source('pages.json'))
const pages = [
  ...config.pages,
  ...(config.subPackages ?? []).flatMap((subpackage: { root: string; pages: { path: string; style: { navigationBarTitleText: string } }[] }) =>
    subpackage.pages.map(page => ({ ...page, path: `${subpackage.root}/${page.path}` })),
  ),
] as { path: string; style: { navigationBarTitleText: string } }[]

it.each([
  ['features/community/Feed.vue', ['关注动态', '我的发布', '我的收藏']],
  ['pages/user/features/community/UserRelations.vue', ['关注的人', '关注管理']],
  ['pages/user/features/community/Tags.vue', ['校园标签']],
  ['pages/user/features/community/UserInfo.vue', ['个人信息']],
  ['pages/plugin/features/school-context/SchoolInfo.vue', ['我的学校']],
  ['pages/user/features/identity/AccountSecurity.vue', ['账号与安全']],
  ['pages/user/features/identity/CancelAccount.vue', ['永久注销账号']],
  ['pages/user/features/identity/CancellationResult.vue', ['注销处理结果']],
  ['pages/user/features/school-changes/SchoolChange.vue', ['申请更换学校']],
  ['features/community/Notifications.vue', ['消息']],
  ['pages/user/policy.vue', ['legalTitles', '协议与政策']],
  ['pages/user/features/feedback/Feedback.vue', ['投诉反馈', '意见反馈']],
  ['pages/user/phonePrivacy.vue', ['核验与隐私']],
] as const)('removes only redundant page-name headings from %s', (path, names) => {
  const template = parse(source(path)).descriptor.template!.content
  const headings = [...template.matchAll(/<text\b[^>]*class="(?:heading|notification-heading)"[^>]*>([\s\S]*?)<\/text>/g)]
  for (const name of names) expect(headings.filter(heading => heading[1].includes(name))).toHaveLength(0)
})

it.each([
  ['pages/tabs/following', '关注动态'],
  ['pages/user/attentions', '关注的人'],
  ['pages/user/tag', '校园标签'],
  ['pages/user/userInfo', '个人信息'],
  ['pages/plugin/index', '我的学校'],
  ['pages/user/accountSecurity', '账号与安全'],
  ['pages/user/cancellation', '永久注销账号'],
  ['pages/user/cancellationResult', '注销处理结果'],
  ['pages/user/schoolChange', '申请更换学校'],
  ['pages/tabs/messages', '消息'],
  ['pages/community/edit', '编辑动态'],
  ['pages/user/onboarding', '完善入驻信息'],
  ['pages/user/policy', '协议与政策'],
  ['pages/user/feedback', '意见反馈'],
  ['pages/user/phonePrivacy', '核验与隐私'],
])('retains the configured identity of %s as %s', (path, title) => {
  expect(pages.find(page => page.path === path)?.style.navigationBarTitleText).toBe(title)
})

it('keeps meaningful tag names even when they happen to equal the page name', async () => {
  const screen = component(new URL('../src/pages/user/features/community/Tags.vue', import.meta.url), {
    '../../../../features/community/home-menu-display': { cachedHomeMenu: () => undefined, readHomeMenu: async () => ({ tags: [{ id: 'tag', name: '校园标签' }] }) },
    '../school-context/context': { requireSchool: async () => true, schoolContext: { id: 'school' }, scopeKey: () => 'school' },
    '../../shared/use-page': { usePage: () => ({ busy: ref(false), error: ref(''), run: (action: (current: () => boolean) => Promise<void>) => action(() => true) }) },
    '../../shared/PageStatus.vue': { default: blank },
  })
  const mounted = mount(screen)
  await mounted.exposed.value.show()
  await nextTick()
  expect(findAll(mounted.root, target => target.props.class === 'heading')).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props.class === 'title').map(text)).toEqual(['校园标签'])
  mounted.unmount()
})

it.each([false, true])('uses one custom navigation title and an accessible back arrow with bound=%s', bound => {
  vi.stubGlobal('uni', { canIUse: () => false })
  const form = {
    bound: ref(bound), nickname: ref('成员'), nicknameLength: ref(2), avatarPath: ref(''), suggestedNickname: ref(''),
    writeUncertain: ref(false), locked: ref(false), documents: ref([{ kind: 'user_agreement', revision: 1 }]),
    schools: ref([]), selected: ref(bound ? 'school' : ''), query: ref(''), more: ref(false), checkedAll: ref(false),
    progress: ref({ first_login: true, registration_profile: {} }), busy: ref(false), error: ref(''),
    loaded: ref(true), needsOnboarding: ref(true), needsConsent: ref(true), missing: ref([]), hide: vi.fn(), stopSearch: vi.fn(),
  }
  const screen = component(new URL('../src/pages/user/features/identity/Onboarding.vue', import.meta.url), {
    './LoginShell.vue': { default: shell }, '../miniapp-users/Avatar.vue': { default: blank },
    '../site/SiteBrand.vue': { default: blank },
    './session': { session: {} }, '../../app/auth-navigation': { redirectToLogin: vi.fn() },
    '../legal-documents/api': { legalTitles }, './onboarding-form': { form },
    '../school-context/SchoolRecommendations.vue': { default: blank },
    '../school-context/api': { schoolsApi: {} },
    '../school-context/school-recommendations': { nearbyCandidate: vi.fn() },
  })
  const mounted = mount(screen)
  expect(findAll(mounted.root, target => target.props.class === 'entry-bar-title').map(text)).toEqual([bound ? '继续登录' : '确认入驻'])
  expect(findAll(mounted.root, target => target.props['aria-label'] === '返回登录').map(text)).toEqual([''])
  expect(text(mounted.root)).toContain(bound ? '当前绑定学校' : '还未选择学校')
  if (!bound) {
    expect(text(mounted.root)).toContain('头像与昵称')
    expect(text(mounted.root)).toContain('选择学校')
    expect(text(mounted.root)).toContain('我已阅读并同意')
    expect(findAll(mounted.root, target => target.type === 'checkbox')).toHaveLength(1)
  }
  mounted.unmount()
})

it.each(['user_agreement', 'privacy_policy', undefined, 'invalid'] as const)('keeps native policy naming and document states for kind=%s', async kind => {
  vi.stubGlobal('uni', { setNavigationBarTitle: vi.fn() })
  const page = {
    document: ref<{ revision: number; updated_at: string; content: string }>(), error: ref(''), busy: ref(false),
    setKind: vi.fn(), show: vi.fn(), hide: vi.fn(), refresh: vi.fn(), dispose: vi.fn(),
  }
  let unload = () => {}
  const unsubscribe = vi.fn()
  const screen = component(new URL('../src/pages/user/policy.vue', import.meta.url), {
    '../shared/business-date': { formatBusinessDateTime },
    '@dcloudio/uni-app': {
      onLoad: (callback: (query: { kind?: string }) => void) => callback({ kind }),
      onShow: vi.fn(), onHide: vi.fn(), onUnload: (callback: () => void) => { unload = callback },
    },
    '../../features/legal-documents/api': { legalTitles, legalDocuments: {} },
    '../../features/legal-documents/policy-page': { createPolicyPage: () => page },
    '../../app/credentials': { credentials: { subscribe: () => unsubscribe } },
    '../../app/auth-navigation': { redirectToLogin: vi.fn() },
    '../../features/identity/session': { session: {}, restoreSession: vi.fn() },
    '../../features/identity/api': { identityApi: {} },
    '../../features/identity/onboarding-form': { form: { progress: ref() } },
  })
  const mounted = mount(screen)
  const headings = () => findAll(mounted.root, target => target.props.class === 'heading')
  const buttons = () => findAll(mounted.root, target => target.type === 'button')
  expect(headings()).toHaveLength(0)
  if (kind === 'user_agreement' || kind === 'privacy_policy') {
    expect(uni.setNavigationBarTitle).toHaveBeenCalledExactlyOnceWith({ title: legalTitles[kind] })
    expect(page.setKind).toHaveBeenCalledWith(kind)
    const published = { revision: 7, updated_at: '2026-12-05T00:00:00Z', content: `${legalTitles[kind]}\n第一条 保留完整正文` }
    page.document.value = published
    page.error.value = '内部网络异常'
    page.busy.value = true
    await nextTick()
    expect(text(mounted.root)).toContain('正在加载正文')
    expect(text(mounted.root)).not.toContain(published.content)
    expect(buttons()).toHaveLength(0)
    page.busy.value = false
    await nextTick()
    expect(text(mounted.root)).toContain('正文加载失败')
    expect(text(mounted.root)).not.toContain(page.error.value)
    expect(text(mounted.root)).not.toContain(published.content)
    expect(buttons().map(text)).toEqual(['重新加载'])
    tap(buttons()[0])
    expect(page.refresh).toHaveBeenCalledOnce()
    page.error.value = ''
    await nextTick()
    expect(text(mounted.root)).toContain('更新于 2026-12-05 08:00:00（北京时间）')
    expect(text(mounted.root)).not.toContain('版本')
    const body = findAll(mounted.root, target => target.props.class === 'policy-body')
    expect(body.map(text)).toEqual([published.content])
    expect(body[0].props.selectable).toBe('')
    expect(text(mounted.root)).toContain('正文结束')
    expect(headings()).toHaveLength(0)
  } else {
    expect(uni.setNavigationBarTitle).not.toHaveBeenCalled()
    expect(page.setKind).not.toHaveBeenCalled()
    expect(text(mounted.root)).toContain('该内容暂不可用')
  }
  expect(buttons()).toHaveLength(0)
  unload()
  expect(unsubscribe).toHaveBeenCalledOnce()
  expect(page.dispose).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('organizes the phone rules and states the verification method directly', () => {
  const screen = component(new URL('../src/pages/user/phonePrivacy.vue', import.meta.url), {
    '../../app/page-lifecycle': { useProtectedScreen: () => ({ allowed: ref(true) }) },
    '../../shared/PageStatus.vue': { default: blank },
  })
  const mounted = mount(screen)
  expect(findAll(mounted.root, target => target.props.class === 'rules-title').map(text)).toEqual([
    '收集什么、用在哪里', '如何保存、保留多久', '如何更换、撤回或反馈',
  ])
  const rules = text(mounted.root)
  expect(rules).not.toMatch(/linjian|核验与隐私/i)
  expect(rules).toContain('平台采用微信手机号进行实名认证。')
  expect(rules).toContain('不影响登录和在原有学校权限内浏览')
  expect(rules).toContain('保留 180 天')
  expect(rules).toContain('保留 24 小时')
  expect(rules).toContain('仍可浏览及按权限删除内容')
  mounted.unmount()
})

it('links to the phone rules from the authorization prompt', () => {
  const phone = {
    binding: ref(), visible: ref(true), busy: ref(false), reading: ref(false), error: ref(''), issue: ref(),
    ensure: vi.fn(), open: vi.fn(), close: vi.fn(), reset: vi.fn(), dispose: vi.fn(), authorize: vi.fn(),
  }
  const screen = component(new URL('../src/features/miniapp-users/PhoneBindingPanel.vue', import.meta.url), {
    './api': { miniappUserApi: {} }, './phone-binding': { createPhoneBinding: () => phone },
    '../../shared/AppIcon.vue': { default: blank },
    '../school-context/context': { scopeKey: () => 'school', onScopeChange: () => vi.fn() },
    '../operations/policy': { uuid: vi.fn() }, '../../shared/use-page': { confirm: vi.fn(), handlePageError: vi.fn() },
  })
  const mounted = mount(screen)
  const links = findAll(mounted.root, target => target.type === 'navigator')
  expect(links).toHaveLength(1)
  expect(links[0].props.url).toBe('/pages/user/phonePrivacy')
  expect(text(links[0])).toBe('查看核验与隐私说明')
  mounted.unmount()
})
