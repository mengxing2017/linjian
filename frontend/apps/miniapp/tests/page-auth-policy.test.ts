import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

const hooks = vi.hoisted(() => ({ onLoad: vi.fn(), onReady: vi.fn(), onShow: vi.fn(), onHide: vi.fn(), onUnload: vi.fn(), onPullDownRefresh: vi.fn(), onReachBottom: vi.fn(), onShareAppMessage: vi.fn() }))
const state = vi.hoisted(() => ({ token: '', user: null as null | { id?: string; bound_school_id: string }, restore: vi.fn(), listeners: new Set<() => void>() }))
vi.mock('@dcloudio/uni-app', () => hooks)
vi.mock('../src/features/identity/session', () => ({ session: state, restoreSession: state.restore }))
vi.mock('../src/app/credentials', () => ({ credentials: {
  get token() { return state.token },
  subscribe: (listener: () => void) => { state.listeners.add(listener); return () => state.listeners.delete(listener) },
} }))
import { useProtectedScreen, useScreen } from '../src/app/page-lifecycle'
import { useLoginRedirect } from '../src/app/use-login-redirect'

const routes = JSON.parse(readFileSync(new URL('../src/pages.json', import.meta.url), 'utf8')).pages as { path: string }[]
const publicPages = ['pages/user/login', 'pages/user/onboarding', 'pages/user/cancellationResult']
const contextualPages = ['pages/user/policy']
const aliases = ['pages/plugin/gate', 'pages/user/bind']
const protectedPages = routes.filter(page => !publicPages.includes(page.path) && !aliases.includes(page.path) && !contextualPages.includes(page.path))
const PageStatus = component(new URL('../src/shared/PageStatus.vue', import.meta.url))

beforeEach(() => {
  vi.clearAllMocks()
  state.token = ''
  state.user = null
  state.listeners.clear()
  state.restore.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('uni', {
    reLaunch: vi.fn().mockResolvedValue(undefined),
    getStorageSync: vi.fn(),
    showToast: vi.fn(),
    setNavigationBarTitle: vi.fn(),
    getWindowInfo: vi.fn(),
    getMenuButtonBoundingClientRect: vi.fn(),
  })
})
afterEach(() => vi.unstubAllGlobals())
async function settle() { for (let turn = 0; turn < 15; turn++) await nextTick() }

function pageFor(path: string) {
  vi.stubGlobal('getCurrentPages', () => [{ route: path }])
  const url = new URL(`../src/${path}.vue`, import.meta.url)
  const source = readFileSync(url, 'utf8')
  const show = vi.fn()
  const mountedBusiness = vi.fn()
  const dependencies: Record<string, unknown> = {
    '@dcloudio/uni-app': hooks,
    '../../app/page-lifecycle': { useProtectedScreen, useScreen },
    '../../app/use-login-redirect': { useLoginRedirect },
    '../../features/school-context/theme': { schoolTheme: {} },
    '../../features/school-context/context': { schoolContext: {} },
    '../../features/site/state': { siteState: { settings: { value: undefined } } },
    '../../shared/home-topbar-layout': { homeTopbarLayout: () => ({ totalHeight: 0 }) },
    '../../shared/use-page': { navigate: vi.fn() },
    '../../features/community/search-route': { postSearchRoute: () => ({ view: 'search', title: '搜索帖子' }) },
    '../../features/identity/return-target': { readReturnTarget: vi.fn(), savePublishTarget: vi.fn() },
    '../../features/identity/session': { session: state },
    '../../features/legal-documents/api': { legalDocuments: { read: vi.fn() }, legalTitles: {} },
  }
  for (const match of source.matchAll(/import (\w+) from '([^']+\.vue)'/g)) {
    const [, name, dependency] = match
    const business = ['Screen', 'Search', 'Feed'].includes(name)
    dependencies[dependency] = { default: name === 'PageStatus' ? PageStatus : defineComponent({
      setup: (_props, { expose }) => {
        if (business) mountedBusiness()
        expose({ show })
        return () => h('view', business ? 'protected-business' : '')
      },
    }) }
  }
  return { mounted: mount(component(url, dependencies)), show, mountedBusiness }
}

it.each(protectedPages)('denies visitor content and business loading on $path', async ({ path }) => {
  const page = pageFor(path)
  for (const [callback] of hooks.onLoad.mock.calls) callback({})
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(page.mountedBusiness).not.toHaveBeenCalled()
  expect(page.show).not.toHaveBeenCalled()
  expect(text(page.mounted.root)).not.toContain('protected-business')
  expect(text(page.mounted.root)).not.toContain('规则版本：linjian-phone-v1')
  expect(uni.reLaunch).toHaveBeenCalledExactlyOnceWith({ url: '/pages/user/login' })
  page.mounted.unmount()
})

it.each(protectedPages)('shows recoverable authentication errors and retries on $path', async ({ path }) => {
  state.token = 'recoverable'
  state.restore.mockRejectedValueOnce(new Error('网络暂不可用'))
  const page = pageFor(path)
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(page.mountedBusiness).not.toHaveBeenCalled()
  expect(text(page.mounted.root)).toContain('网络暂不可用')
  expect(uni.reLaunch).not.toHaveBeenCalled()
  state.user = { bound_school_id: 'school' }
  const retry = findAll(page.mounted.root, target => target.type === 'button' && text(target) === '重试')
  expect(retry).toHaveLength(1)
  tap(retry[0])
  await settle()
  if (path === 'pages/user/phonePrivacy') expect(text(page.mounted.root)).toContain('规则版本：linjian-phone-v1')
  else {
    expect(page.mountedBusiness).toHaveBeenCalledOnce()
    expect(page.show).toHaveBeenCalledOnce()
  }
  page.mounted.unmount()
})

it.each(aliases)('redirects the compatibility login entry $0 without mounting a login screen', async path => {
  const page = pageFor(path)
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(page.mountedBusiness).not.toHaveBeenCalled()
  expect(uni.reLaunch).toHaveBeenCalledExactlyOnceWith({ url: '/pages/user/login' })
  page.mounted.unmount()
})

it.each(publicPages)('does not apply the business token guard to $0', async path => {
  const page = pageFor(path)
  for (const [callback] of hooks.onLoad.mock.calls) callback({})
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(state.restore).not.toHaveBeenCalled()
  expect(uni.reLaunch).not.toHaveBeenCalled()
  page.mounted.unmount()
})

it.each(aliases)('offers a retry when redirecting the compatibility entry $0 fails', async path => {
  vi.mocked(uni.reLaunch).mockRejectedValueOnce(new Error('failed'))
  const page = pageFor(path)
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(text(page.mounted.root)).toContain('登录页未能打开，请重试')
  expect(uni.reLaunch).toHaveBeenCalledOnce()
  tap(findAll(page.mounted.root, target => target.type === 'button')[0])
  await settle()
  expect(uni.reLaunch).toHaveBeenCalledTimes(2)
  page.mounted.unmount()
})

it('does not redirect away while a cancellation submission is resolving a revoked session', async () => {
  vi.stubGlobal('getCurrentPages', () => [{ route: 'pages/user/cancellation' }])
  state.token = 'authenticated'; state.user = { bound_school_id: 'school' }
  let suspended = false
  let retry!: () => Promise<void>
  const mounted = mount(defineComponent({ setup() {
    const page = useProtectedScreen(false, () => suspended)
    retry = page.retry
    return () => h('view', page.allowed.value ? 'allowed' : 'checking')
  } }))
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(text(mounted.root)).toBe('allowed')
  suspended = true; state.token = ''; state.user = null
  for (const listener of state.listeners) listener()
  await settle()
  expect(uni.reLaunch).not.toHaveBeenCalled()
  suspended = false
  await retry(); await settle()
  expect(uni.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/login' })
  mounted.unmount()
})

it('restores a matching pending cancellation from a cold protected-page entry before loading business content', async () => {
  state.token = 'old-token'; state.user = { id: 'account', bound_school_id: 'school' }
  vi.mocked(uni.getStorageSync).mockReturnValue({
    input: { challenge: 'a'.repeat(64), request_key: 'original-key' },
    accountScope: 'account', expiresAt: Date.now() + 60_000,
  })
  const page = pageFor('pages/index/index')
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(state.restore).not.toHaveBeenCalled()
  expect(page.mountedBusiness).not.toHaveBeenCalled()
  expect(uni.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/cancellationResult' })
  page.mounted.unmount()
})

it('dispatches once when the native ref arrives after onReady and authentication', async () => {
  state.token = 'authenticated'; state.user = { bound_school_id: 'school' }
  let page!: ReturnType<typeof useProtectedScreen>
  const mounted = mount(defineComponent({ setup() { page = useProtectedScreen(); return () => h('view') } }))
  for (const [callback] of hooks.onShow.mock.calls) callback()
  for (const [callback] of hooks.onReady.mock.calls) callback()
  await settle()
  expect(page.allowed.value).toBe(true)
  const show = vi.fn()
  page.screen.value = { show }
  await settle()
  expect(show).toHaveBeenCalledOnce()
  for (const [callback] of hooks.onReady.mock.calls) callback()
  await settle()
  expect(show).toHaveBeenCalledOnce()
  for (const [callback] of hooks.onHide.mock.calls) callback()
  page.screen.value = { show }
  await settle()
  expect(show).toHaveBeenCalledOnce()
  for (const [callback] of hooks.onShow.mock.calls) callback()
  await settle()
  expect(show).toHaveBeenCalledTimes(2)
  mounted.unmount()
})
