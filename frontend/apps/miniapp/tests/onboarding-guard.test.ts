import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
const hooks = vi.hoisted(() => ({ onReady: vi.fn(), onShow: vi.fn(), onHide: vi.fn(), onPullDownRefresh: vi.fn(), onReachBottom: vi.fn(), onShareAppMessage: vi.fn(), onLoad: vi.fn() }))
const state = vi.hoisted(() => ({ token: '', user: null as null | { bound_school_id: string }, restore: vi.fn(), subscribe: vi.fn().mockReturnValue(() => {}) }))
vi.mock('@dcloudio/uni-app', () => hooks)
vi.mock('vue', async original => ({ ...await original<typeof import('vue')>(), onUnmounted: vi.fn() }))
vi.mock('../src/features/identity/session', () => ({ session: state, restoreSession: state.restore }))
vi.mock('../src/app/credentials', () => ({ credentials: { get token() { return state.token }, subscribe: state.subscribe } }))
import { useProtectedScreen } from '../src/app/page-lifecycle'
afterEach(() => { state.user = null; state.token = ''; vi.clearAllMocks(); vi.unstubAllGlobals() })
it('does not mount or load protected content for a visitor and keeps public pages outside the guard', async () => {
  const launch = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('uni', { reLaunch: launch })
  state.restore.mockResolvedValue(undefined)
  const { screen, allowed } = useProtectedScreen()
  const show = vi.fn()
  screen.value = { show }
  hooks.onShow.mock.calls[0][0]()
  await nextTick(); await nextTick()
  expect(allowed.value).toBe(false)
  expect(show).not.toHaveBeenCalled()
  expect(launch).toHaveBeenCalledWith({ url: '/pages/user/login' })
})
it('loads protected content only after the restored session has a bound school', async () => {
  vi.stubGlobal('uni', { reLaunch: vi.fn() })
  state.user = { bound_school_id: 'school' }
  state.restore.mockResolvedValue(undefined)
  const { screen, allowed } = useProtectedScreen()
  const show = vi.fn()
  screen.value = { show }
  hooks.onShow.mock.calls[0][0]()
  await nextTick(); await nextTick(); await nextTick()
  expect(allowed.value).toBe(true)
  expect(show).toHaveBeenCalledOnce()
})
it('redirects an active protected page after credential revocation instead of leaving an empty root', async () => {
  const launch = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('uni', { reLaunch: launch })
  state.user = { bound_school_id: 'school' }
  state.restore.mockResolvedValue(undefined)
  const { allowed } = useProtectedScreen()
  hooks.onShow.mock.calls[0][0]()
  await nextTick(); await nextTick(); await nextTick()
  expect(allowed.value).toBe(true)
  state.user = null
  state.subscribe.mock.calls[0][0]()
  await nextTick(); await nextTick(); await nextTick()
  expect(allowed.value).toBe(false)
  expect(launch).toHaveBeenCalledWith({ url: '/pages/user/login' })
})
it('does not redirect from a cached hidden root when credentials change', async () => {
  const launch = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('uni', { reLaunch: launch })
  state.restore.mockResolvedValue(undefined)
  useProtectedScreen()
  hooks.onHide.mock.calls[0][0]()
  state.subscribe.mock.calls[0][0]()
  await nextTick()
  expect(launch).not.toHaveBeenCalled()
})

it('does not turn a transient restoration failure into a forced login', async () => {
  const launch = vi.fn()
  const toast = vi.fn()
  vi.stubGlobal('uni', { reLaunch: launch, showToast: toast })
  state.token = 'recoverable'
  state.restore.mockRejectedValue(new Error('网络暂不可用'))
  const { allowed } = useProtectedScreen()
  hooks.onShow.mock.calls[0][0]()
  await nextTick(); await nextTick()
  expect(allowed.value).toBe(false)
  expect(launch).not.toHaveBeenCalled()
  expect(toast).toHaveBeenCalledWith({ title: '网络暂不可用', icon: 'none' })
})
