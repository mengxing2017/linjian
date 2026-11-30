import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
const hooks = vi.hoisted(() => ({ onReady: vi.fn(), onShow: vi.fn(), onHide: vi.fn(), onPullDownRefresh: vi.fn(), onReachBottom: vi.fn(), onShareAppMessage: vi.fn(), onLoad: vi.fn() }))
const state = vi.hoisted(() => ({ token: '', user: null as null | { bound_school_id: string }, restore: vi.fn(), subscribe: vi.fn().mockReturnValue(() => {}), clear: vi.fn() }))
vi.mock('@dcloudio/uni-app', () => hooks)
vi.mock('vue', async original => ({ ...await original<typeof import('vue')>(), onUnmounted: vi.fn() }))
vi.mock('../src/features/identity/session', () => ({ session: state, restoreSession: state.restore }))
vi.mock('../src/app/credentials', () => ({ credentials: { get token() { return state.token }, subscribe: state.subscribe, clear: state.clear } }))
import { useProtectedScreen } from '../src/app/page-lifecycle'

beforeEach(() => {
  state.user = null
  state.token = ''
  state.restore.mockReset().mockResolvedValue(undefined)
  state.clear.mockImplementation(() => { state.token = ''; state.user = null; state.subscribe.mock.calls[0][0]() })
  vi.stubGlobal('getCurrentPages', () => [{ route: 'pages/index/index' }])
  vi.stubGlobal('uni', { reLaunch: vi.fn().mockResolvedValue(undefined), showToast: vi.fn(), stopPullDownRefresh: vi.fn() })
})
afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals() })
async function settle() { for (let turn = 0; turn < 15; turn++) await nextTick() }
function member() { state.token = 'valid'; state.user = { bound_school_id: 'school' } }

it('never restores or loads business content without credentials', async () => {
  const { screen, allowed } = useProtectedScreen()
  const show = vi.fn()
  screen.value = { show }
  hooks.onShow.mock.calls[0][0]()
  hooks.onReady.mock.calls[0][0]()
  await settle()
  expect(allowed.value).toBe(false)
  expect(state.restore).not.toHaveBeenCalled()
  expect(show).not.toHaveBeenCalled()
  expect(uni.reLaunch).toHaveBeenCalledExactlyOnceWith({ url: '/pages/user/login' })
})

it('loads protected content only after the restored session has a bound school', async () => {
  member()
  const { screen, allowed, checking } = useProtectedScreen()
  const show = vi.fn()
  screen.value = { show }
  hooks.onShow.mock.calls[0][0]()
  await settle()
  expect(allowed.value).toBe(true)
  expect(checking.value).toBe(false)
  expect(show).toHaveBeenCalledOnce()
})

it('redirects an active protected page after credential revocation', async () => {
  member()
  const { allowed } = useProtectedScreen()
  hooks.onShow.mock.calls[0][0]()
  await settle()
  expect(allowed.value).toBe(true)
  state.clear()
  expect(allowed.value).toBe(false)
  await settle()
  expect(uni.reLaunch).toHaveBeenCalledOnce()
})

it('does not redirect from a cached hidden root when credentials change', async () => {
  useProtectedScreen()
  hooks.onHide.mock.calls[0][0]()
  state.clear()
  await settle()
  expect(uni.reLaunch).not.toHaveBeenCalled()
})

it.each(['网络暂不可用', '服务不可用', 'API 未配置'])('keeps credentials and exposes a retry after %s', async message => {
  state.token = 'recoverable'
  state.restore.mockRejectedValueOnce(new Error(message))
  const { allowed, checking, error, retry } = useProtectedScreen()
  hooks.onShow.mock.calls[0][0]()
  await settle()
  expect(allowed.value).toBe(false)
  expect(checking.value).toBe(false)
  expect(error.value).toBe(message)
  expect(state.clear).not.toHaveBeenCalled()
  expect(uni.reLaunch).not.toHaveBeenCalled()
  member()
  await retry()
  expect(allowed.value).toBe(true)
  expect(error.value).toBe('')
})

it('does not turn a business show failure into logout or unmount the screen', async () => {
  member()
  const { screen, allowed } = useProtectedScreen()
  screen.value = { show: vi.fn().mockRejectedValue(new Error('业务加载失败')) }
  hooks.onShow.mock.calls[0][0]()
  await settle()
  expect(allowed.value).toBe(true)
  expect(uni.reLaunch).not.toHaveBeenCalled()
  expect(uni.showToast).toHaveBeenCalledWith({ title: '业务加载失败', icon: 'none' })
})

it('revokes an incomplete session without a login/home loop', async () => {
  state.token = 'incomplete'
  state.user = { bound_school_id: '' }
  useProtectedScreen()
  hooks.onShow.mock.calls[0][0]()
  await settle()
  expect(state.clear).toHaveBeenCalledOnce()
  expect(uni.reLaunch).toHaveBeenCalledOnce()
})

it('shows a retryable navigation failure without automatically retrying', async () => {
  vi.mocked(uni.reLaunch).mockRejectedValueOnce(new Error('failed'))
  const { error, retry } = useProtectedScreen()
  hooks.onShow.mock.calls[0][0]()
  await settle()
  expect(error.value).toBe('登录页未能打开，请重试')
  expect(uni.reLaunch).toHaveBeenCalledOnce()
  await retry()
  expect(uni.reLaunch).toHaveBeenCalledTimes(2)
  expect(error.value).toBe('')
})

it('ignores an old restoration failure after credentials change', async () => {
  member()
  let reject!: (error: Error) => void
  state.restore.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail }))
  const { allowed, error } = useProtectedScreen()
  hooks.onShow.mock.calls[0][0]()
  await settle()
  state.subscribe.mock.calls[0][0]()
  await settle()
  expect(allowed.value).toBe(true)
  reject(new Error('旧请求失败'))
  await settle()
  expect(allowed.value).toBe(true)
  expect(error.value).toBe('')
  expect(uni.reLaunch).not.toHaveBeenCalled()
})

it('stops pull-down refresh even when restoration fails', async () => {
  state.token = 'recoverable'
  state.restore.mockRejectedValue(new Error('offline'))
  useProtectedScreen()
  hooks.onPullDownRefresh.mock.calls[0][0]()
  await settle()
  expect(uni.stopPullDownRefresh).toHaveBeenCalledOnce()
})
