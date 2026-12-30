import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineComponent, h, nextTick, ref } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { documentIcon } from '../src/shared/icons'

afterEach(() => vi.unstubAllGlobals())

const summaries = [
  { id: 'user_agreement', kind: 'user_agreement', revision: 2, updated_at: '2026-11-24T00:00:00Z' },
  { id: 'privacy_policy', kind: 'privacy_policy', revision: 3, updated_at: '2026-11-24T00:00:00Z' },
]

it('uses class-only selectors for legal row actions', () => {
  const source = readFileSync(new URL('../src/features/legal-documents/LegalLinks.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).not.toMatch(/(?:^|[,{\s])button(?:[\s.#:\[]|$)|:last-child|\[disabled\]/m)
  expect(source).toContain("'legal-action-bordered': index < documents.length - 1")
})

function setup() {
  const list = vi.fn().mockResolvedValue(summaries)
  const navigateTo = vi.fn()
  const navigate = vi.fn()
  const openUserHome = vi.fn()
  vi.stubGlobal('uni', { navigateTo })
  const blank = defineComponent({ setup: () => () => h('view') })
  const contacts = defineComponent({ setup: () => () => h('view', '平台服务') })
  const menu = defineComponent({ props: ['title', 'icon'], emits: ['activate'], setup: (props, { emit }) => () => h('button', { 'data-icon': props.icon, onTap: () => emit('activate') }, props.title) })
  const links = component(new URL('../src/features/legal-documents/LegalLinks.vue', import.meta.url), {
    '../../shared/MenuItem.vue': { default: menu },
    '../../shared/AppIcon.vue': { default: blank },
    '../../shared/icons': { documentIcon },
    './api': { legalDocuments: { list }, legalTitles: { user_agreement: '用户协议', privacy_policy: '隐私政策' } },
    './directory-cache': { cachedLegalDirectory: () => undefined, readLegalDirectory: list },
  })
  const page = { busy: ref(false), error: ref('学校资料加载失败'), show: vi.fn().mockResolvedValue(undefined), hide: vi.fn(), dispose: vi.fn(), resetProfile: vi.fn(), reloadProfile: vi.fn() }
  const screen = component(new URL('../src/features/community/Profile.vue', import.meta.url), {
    './user-home-navigation': { openUserHome },
    '../../app/auth-navigation': { redirectToLogin: vi.fn() },
    '../operations/CustomerContacts.vue': { default: contacts },
    '../legal-documents/LegalLinks.vue': { default: links },
    '../../shared/MenuItem.vue': { default: menu },
    '../miniapp-users/Avatar.vue': { default: blank },
    '../miniapp-users/profile-display': { cachedProfileDisplay: () => undefined, readProfileDisplay: vi.fn() },
    '../identity/session': { session: { user: { id: 'user', bound_school_id: 'school' } }, restoreSession: vi.fn(), logout: vi.fn() },
    '../school-context/context': { schoolContext: { id: 'school', school: { name: '学校' } }, loadSchool: vi.fn(), scopeKey: () => 'scope', onScopeChange: () => vi.fn() },
    '../../app/credentials': { credentials: { revision: 1 } },
    '../../shared/use-page': { usePage: () => ({ busy: ref(false), error: ref(''), run: vi.fn() }), navigate, confirm: vi.fn(), handlePageError: vi.fn() },
    '../../shared/PageStatus.vue': { default: blank },
    './use-contacts-page': { createContactsPage: () => page },
  })
  return { mounted: mount(screen), list, navigateTo, navigate, page, openUserHome }
}


it('keeps personal content navigation without a disliked content entry', () => {
  const { mounted, navigate } = setup()
  expect(text(mounted.root)).not.toContain('不喜欢的内容')
  for (const [title, url] of [
    ['我的发布', '/pages/index/search?view=mine'],
    ['我的收藏', '/pages/index/search?view=collect'],
    ['关注的人', '/pages/user/attentions'],
  ]) {
    const entries = findAll(mounted.root, target => target.type === 'button' && text(target) === title)
    expect(entries).toHaveLength(1)
    tap(entries[0])
    expect(navigate).toHaveBeenLastCalledWith(url)
  }
  mounted.unmount()
})

it('opens the owner homepage from the profile avatar', () => {
  const { mounted, openUserHome } = setup()
  tap(findAll(mounted.root, node => node.props['aria-label'] === '进入我的个人主页')[0])
  expect(openUserHome).toHaveBeenCalledWith('user')
  mounted.unmount()
})

it('places platform services between personal content and account settings', () => {
  const { mounted } = setup()
  expect(text(mounted.root)).toMatch(/关注的人.*平台服务.*个人信息.*退出登录/s)
  mounted.unmount()
})

it('shows both configured policies directly on the profile independently of school loading', async () => {
  const { mounted, list, navigateTo, page } = setup()
  await mounted.exposed.value.show()
  await nextTick()
  expect(list).toHaveBeenCalledOnce()
  expect(page.show).toHaveBeenCalledOnce()
  for (const [title, kind, icon] of [['用户协议', 'user_agreement', 'agreement'], ['隐私政策', 'privacy_policy', 'privacy-policy']]) {
    const entry = findAll(mounted.root, target => target.type === 'button' && text(target) === title)
    expect(entry).toHaveLength(1)
    expect(entry[0].props['data-icon']).toBe(icon)
    tap(entry[0])
    expect(navigateTo).toHaveBeenLastCalledWith({ url: `/pages/user/policy?kind=${kind}` })
  }
  mounted.unmount()
})

it('shows only configured policies and refreshes them on re-entry', async () => {
  const { mounted, list } = setup()
  list.mockResolvedValueOnce([summaries[0]])
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('用户协议')
  expect(text(mounted.root)).not.toContain('隐私政策')
  mounted.exposed.value.hide()
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('隐私政策')
  expect(list).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('does not invent entries when no policies have been configured', async () => {
  const { mounted, list } = setup()
  list.mockResolvedValueOnce([])
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).not.toContain('用户协议')
  expect(text(mounted.root)).not.toContain('隐私政策')
  mounted.unmount()
})

it('offers an independent retry when policies fail to load', async () => {
  const { mounted, list, page } = setup()
  list.mockRejectedValueOnce(new Error('网络异常'))
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('协议与政策加载失败')
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '重试')[0])
  await nextTick()
  await nextTick()
  expect(text(mounted.root)).toContain('用户协议')
  expect(text(mounted.root)).toContain('隐私政策')
  expect(text(mounted.root)).not.toContain('协议与政策加载失败')
  expect(page.show).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('ignores a late policy response after leaving the profile', async () => {
  const { mounted, list, page } = setup()
  let resolve!: (value: typeof summaries) => void
  list.mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  await mounted.exposed.value.show()
  mounted.exposed.value.hide()
  resolve(summaries)
  await nextTick()
  await nextTick()
  expect(page.hide).toHaveBeenCalledOnce()
  expect(text(mounted.root)).not.toContain('用户协议')
  expect(text(mounted.root)).not.toContain('隐私政策')
  mounted.unmount()
})

it('places personal content before account security without a duplicate settings entry', async () => {
  const { mounted, navigate } = setup()
  await nextTick()
  const content = text(mounted.root)
  expect(content.indexOf('我的内容')).toBeLessThan(content.indexOf('账号与安全'))
  expect(findAll(mounted.root, target => target.type === 'button' && text(target) === '设置')).toHaveLength(0)
  for (const [title, path] of [
    ['我的发布', '/pages/index/search?view=mine'],
    ['我的收藏', '/pages/index/search?view=collect'],
    ['关注的人', '/pages/user/attentions'],
    ['账号与安全', '/pages/user/accountSecurity'],
    ['意见反馈', '/pages/user/feedback'],
  ]) {
    const entries = findAll(mounted.root, target => target.type === 'button' && text(target) === title)
    expect(entries).toHaveLength(1)
    tap(entries[0])
    expect(navigate).toHaveBeenLastCalledWith(path)
  }
  mounted.unmount()
})

it('keeps school changes off the profile and preserves personal information navigation', () => {
  const { mounted, navigate } = setup()
  const icons = findAll(mounted.root, node => node.type === 'button' && node.props['aria-label'] === '申请更换学校')
  expect(icons).toHaveLength(0)
  expect(text(mounted.root)).not.toContain('申请更换学校')
  expect(text(mounted.root)).not.toContain('审核通过后更新学校归属')
  expect(text(mounted.root)).not.toContain('换校申请与审核结果')
  const entries = findAll(mounted.root, node => node.type === 'button' && text(node) === '个人信息')
  expect(entries).toHaveLength(1)
  tap(entries[0])
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/pages/user/userInfo')
  mounted.unmount()
})

function setupRows(props: Record<string, unknown> = { inline: true, layout: 'rows' }) {
  const list = vi.fn().mockResolvedValue(summaries)
  const navigateTo = vi.fn()
  vi.stubGlobal('uni', { navigateTo })
  const blank = defineComponent({ setup: () => () => h('view') })
  const menu = defineComponent({ props: ['title'], setup: props => () => h('button', { class: 'default-menu' }, props.title) })
  let cached: { value: unknown; savedAt: number } | undefined
  const links = component(new URL('../src/features/legal-documents/LegalLinks.vue', import.meta.url), {
    '../../shared/MenuItem.vue': { default: menu },
    '../../shared/AppIcon.vue': { default: blank },
    '../../shared/icons': { documentIcon: () => 'application' },
    './api': { legalDocuments: { list }, legalTitles: { user_agreement: '用户协议', privacy_policy: '隐私政策' } },
    './directory-cache': { cachedLegalDirectory: () => cached, readLegalDirectory: () => {
      const promise = list() as Promise<unknown>
      void promise.then(value => { cached = { value, savedAt: 0 } }, () => {})
      return promise
    } },
  })
  return { mounted: mount(links, props), list, navigateTo }
}

function deferredPolicies() {
  let resolve!: (value: typeof summaries) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<typeof summaries>((finish, fail) => { resolve = finish; reject = fail })
  return { promise, resolve, reject }
}

it('shows a loading status without inventing policy rows and deduplicates concurrent loads', async () => {
  const { mounted, list, navigateTo } = setupRows()
  const request = deferredPolicies()
  list.mockReturnValueOnce(request.promise)
  const pending = mounted.exposed.value.show()
  await mounted.exposed.value.show()
  await nextTick()
  expect(list).toHaveBeenCalledOnce()
  expect(text(mounted.root)).toContain('正在读取协议目录')
  expect(text(mounted.root)).not.toContain('用户协议')
  expect(findAll(mounted.root, node => node.props['aria-busy'] === true)).toHaveLength(1)
  request.resolve(summaries)
  await pending
  await nextTick()
  const entries = findAll(mounted.root, node => node.type === 'button')
  expect(entries).toHaveLength(2)
  expect(String(entries[0].props.class)).toContain('legal-action-bordered')
  expect(String(entries[1].props.class)).not.toContain('legal-action-bordered')
  expect(text(entries[0])).toBe('用户协议')
  expect(text(entries[1])).toBe('隐私政策')
  tap(entries[1])
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ url: '/pages/user/policy?kind=privacy_policy' })
  mounted.unmount()
})

it('uses a full-width recovery after initial failure and prevents duplicate retries', async () => {
  const { mounted, list } = setupRows()
  list.mockRejectedValueOnce(new Error('network'))
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('协议与政策加载失败')
  const recovery = findAll(mounted.root, node => node.type === 'button')[0]
  expect(recovery.props.class).toBe('legal-recovery')
  expect(recovery.props.size).toBeUndefined()
  const request = deferredPolicies()
  list.mockReturnValueOnce(request.promise)
  tap(recovery)
  tap(recovery)
  await nextTick()
  expect(list).toHaveBeenCalledTimes(2)
  expect(text(mounted.root)).toContain('正在读取协议目录')
  request.resolve(summaries)
  await nextTick()
  await nextTick()
  expect(text(mounted.root)).toContain('用户协议')
  expect(text(mounted.root)).not.toContain('加载失败')
  mounted.unmount()
})

it('offers an explicit empty state and keeps recovery disabled while reloading an empty directory', async () => {
  const { mounted, list } = setupRows()
  list.mockResolvedValueOnce([])
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('暂无可展示的协议与政策')
  expect(text(mounted.root)).not.toContain('用户协议')
  const request = deferredPolicies()
  list.mockReturnValueOnce(request.promise)
  tap(findAll(mounted.root, node => node.type === 'button')[0])
  await nextTick()
  const recovery = findAll(mounted.root, node => node.type === 'button')[0]
  expect(recovery.props.disabled).toBe(true)
  expect(text(recovery)).toBe('正在重新加载…')
  tap(recovery)
  expect(list).toHaveBeenCalledTimes(2)
  request.resolve(summaries)
  await nextTick()
  await nextTick()
  expect(text(mounted.root)).not.toContain('暂无可展示')
  mounted.unmount()
})

it('retains cached policy rows with a stale warning when refresh fails and clears it after recovery', async () => {
  const { mounted, list, navigateTo } = setupRows()
  await mounted.exposed.value.show()
  list.mockRejectedValueOnce(new Error('offline'))
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('目录更新失败，当前显示上次读取的内容')
  expect(text(mounted.root)).toContain('隐私政策')
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '用户协议')[0])
  expect(navigateTo).toHaveBeenCalledWith({ url: '/pages/user/policy?kind=user_agreement' })
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '重新加载协议与政策')[0])
  await nextTick()
  await nextTick()
  expect(text(mounted.root)).not.toContain('目录更新失败')
  mounted.unmount()
})

it.each(['resolve', 'reject'] as const)('ignores an old %s after hide and permits a fresh load immediately', async outcome => {
  const { mounted, list } = setupRows()
  const old = deferredPolicies()
  const fresh = deferredPolicies()
  list.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
  const pending = mounted.exposed.value.show()
  mounted.exposed.value.hide()
  const next = mounted.exposed.value.show()
  if (outcome === 'resolve') old.resolve(summaries)
  else old.reject(new Error('old failure'))
  await pending
  await nextTick()
  expect(text(mounted.root)).toContain('正在读取协议目录')
  expect(text(mounted.root)).not.toContain('用户协议')
  expect(text(mounted.root)).not.toContain('加载失败')
  await mounted.exposed.value.show()
  expect(list).toHaveBeenCalledTimes(2)
  fresh.resolve([summaries[1]])
  await next
  await nextTick()
  expect(text(mounted.root)).toContain('隐私政策')
  expect(text(mounted.root)).not.toContain('用户协议')
  mounted.unmount()
})

it.each([{}, { inline: true }])('keeps the default legal menu and retry presentation for props %j', async props => {
  const { mounted, list } = setupRows(props)
  list.mockRejectedValueOnce(new Error('network'))
  await mounted.exposed.value.show()
  await nextTick()
  const retry = findAll(mounted.root, node => node.type === 'button')[0]
  expect(text(retry)).toBe('重试')
  expect(retry.props.size).toBe(props.inline ? 'mini' : undefined)
  tap(retry)
  await nextTick()
  await nextTick()
  expect(findAll(mounted.root, node => node.props.class === 'default-menu')).toHaveLength(2)
  expect(text(mounted.root)).not.toContain('暂无可展示')
  mounted.unmount()
})
