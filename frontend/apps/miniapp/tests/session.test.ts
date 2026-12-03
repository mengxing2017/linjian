import { sessionCredentials } from './session-credentials'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
const api = vi.hoisted(() => ({
  startOnboarding: vi.fn(),
  session: vi.fn(),
  logoutMiniapp: vi.fn(),
  profile: vi.fn(),
}))
vi.mock('../src/features/identity/api', () => ({ identityApi: api }))
import {
  session,
  startLogin,
  acceptLogin,
  restoreSession,
  logout,
  refreshUser,
  requireLogin,
} from '../src/features/identity/session'
import { credentials } from '../src/app/credentials'
const user = {
  id: 'u',
  username: 'member',
  display_name: '成员',
  bound_school_id: 's',
  grants: [],
  platform_admin: false,
}
beforeEach(() => {
  vi.stubGlobal('uni', {
    login: vi.fn().mockResolvedValue({ code: 'fresh' }),
    getStorageSync: vi.fn(),
    getStorageInfoSync: vi
      .fn()
      .mockReturnValue({
        keys: ['linjian:miniapp:group-qrcode:u:s:r', 'linjian:miniapp:group-qrcode:other:s:r'],
      }),
    setStorageSync: vi.fn(),
    removeStorageSync: vi.fn(),
  })
  credentials.clear()
  session.ready = false
  session.error = ''
  api.startOnboarding.mockReset()
  api.session.mockReset()
  api.logoutMiniapp.mockReset()
})
afterEach(() => vi.unstubAllGlobals())
it('does not recursively restore when a successful response leaves credentials near expiry', async () => {
  credentials.accept({ ...sessionCredentials(), access_expires_at: new Date(Date.now() + 1000).toISOString() })
  api.session.mockResolvedValue({ user })
  expect(requireLogin()).toBe(false)
  await restoreSession()
  await Promise.resolve(); await Promise.resolve()
  expect(session.ready).toBe(true)
  expect(api.session).toHaveBeenCalledOnce()
})
it('does not apply a session refresh when its page operation has expired', async () => {
  session.user = user
  api.session.mockResolvedValue({ user: { ...user, display_name: '过期昵称' } })
  await refreshUser(() => false)
  expect(session.user.display_name).toBe('成员')
  await refreshUser(() => true)
  expect(session.user.display_name).toBe('过期昵称')
})
it('coalesces concurrent interactive logins and persists only the resulting session', async () => {
  api.startOnboarding.mockResolvedValue({ state: 'consent_required', ticket: 'restricted' })
  await Promise.all([startLogin(), startLogin()])
  expect(uni.login).toHaveBeenCalledOnce()
  expect(api.startOnboarding).toHaveBeenCalledOnce()
  expect(api.startOnboarding).toHaveBeenCalledWith('fresh')
  expect(credentials.token).toBe('')
  expect(session.user).toBeNull()
  acceptLogin({ ...sessionCredentials('c'), state: 'ready', user })
  expect(credentials.token).toBe('c'.repeat(64))
  expect(session.user?.id).toBe('u')
})
it('does not accept a late login result after logout', async () => {
  let finish: (value: unknown) => void = () => {}
  vi.mocked(uni.login).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve
    }) as never,
  )
  const pending = startLogin()
  await logout()
  finish({ code: 'late' })
  await expect(pending).rejects.toThrow('已取消')
  expect(api.startOnboarding).not.toHaveBeenCalled()
  expect(credentials.token).toBe('')
})

it('releases login busy state when WeChat never responds and allows a manual retry', async () => {
  vi.useFakeTimers()
  try {
    vi.mocked(uni.login).mockReturnValueOnce(new Promise(() => {}) as never)
    const pending = startLogin()
    const failed = expect(pending).rejects.toThrow('微信登录超时')
    await vi.advanceTimersByTimeAsync(10000)
    await failed
    expect(session.busy).toBe(false)
    expect(api.startOnboarding).not.toHaveBeenCalled()
    api.startOnboarding.mockResolvedValueOnce({ state: 'consent_required', ticket: 'retry' })
    await expect(startLogin()).resolves.toMatchObject({ ticket: 'retry' })
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('does not let cancellation of an old WeChat login overwrite a newly accepted session', async () => {
  vi.mocked(uni.login).mockReturnValueOnce(new Promise(() => {}) as never)
  const pending = startLogin()
  acceptLogin({ ...sessionCredentials('c'), state: 'ready', user })
  await expect(pending).rejects.toThrow('已取消')
  expect(session.user?.id).toBe('u')
  expect(session.error).toBe('')
  expect(session.state).toBe('authenticated')
  expect(api.startOnboarding).not.toHaveBeenCalled()
})
it('allows restore retry after a transient network error and does not invent an authenticated user', async () => {
  credentials.accept(sessionCredentials())
  api.session.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ user, csrf: '' })
  await expect(restoreSession()).rejects.toThrow('offline')
  expect(session.user).toBeNull()
  expect(session.ready).toBe(false)
  await restoreSession()
  expect(session.user?.id).toBe('u')
  expect(api.session).toHaveBeenCalledTimes(2)
})
it('clears local credentials even when server logout cannot be confirmed', async () => {
  credentials.accept(sessionCredentials())
  session.user = user
  api.logoutMiniapp.mockRejectedValue(new Error('offline'))
  await expect(logout()).rejects.toThrow('offline')
  expect(credentials.token).toBe('')
  expect(session.user).toBeNull()
  expect(uni.removeStorageSync).toHaveBeenCalledWith('linjian:miniapp:group-qrcode:u:s:r')
  expect(uni.removeStorageSync).not.toHaveBeenCalledWith('linjian:miniapp:group-qrcode:other:s:r')
})

it('still revokes the remote family when local storage removal fails', async () => {
  acceptLogin({ ...sessionCredentials(), state: 'ready' })
  vi.mocked(uni.removeStorageSync).mockImplementationOnce(() => {
    throw new Error('storage failure')
  })
  api.logoutMiniapp.mockResolvedValue(null)
  await expect(logout()).rejects.toThrow('storage failure')
  expect(api.logoutMiniapp).toHaveBeenCalledWith('b'.repeat(64))
  expect(credentials.token).toBe('')
  expect(session.user).toBeNull()
})

it('rejects incomplete credentials instead of accepting the old token-only protocol', () => {
  expect(() =>
    acceptLogin({ id: 'current', state: 'ready', token: 'old', user } as unknown as Parameters<
      typeof acceptLogin
    >[0]),
  ).toThrow('凭据格式不合法')
  expect(credentials.token).toBe('')
})

it('clears a modern login immediately without erasing a later login when remote logout finishes', async () => {
  const value = { ...sessionCredentials(), state: 'ready' as const, user }
  acceptLogin(value)
  let finish!: () => void
  api.logoutMiniapp.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve
    }),
  )
  const pending = logout()
  expect(credentials.token).toBe('')
  expect(session.user).toBeNull()
  acceptLogin({
    ...value,
    access_token: 'c'.repeat(64),
    refresh_token: 'd'.repeat(64),
    family_id: 'new-family',
  })
  finish()
  await pending
  expect(credentials.token).toBe('c'.repeat(64))
  expect(session.user?.id).toBe('u')
  expect(session.state).toBe('authenticated')
})

it('does not overwrite a new login with a late restoration failure', async () => {
  credentials.accept(sessionCredentials())
  let fail!: (error: Error) => void
  api.session.mockReturnValue(
    new Promise((_resolve, reject) => {
      fail = reject
    }),
  )
  const pending = restoreSession()
  acceptLogin({ ...sessionCredentials('c'), state: 'ready', user })
  fail(new Error('old restore failed'))
  await expect(pending).rejects.toThrow('old restore failed')
  expect(session.user?.id).toBe('u')
  expect(session.state).toBe('authenticated')
  expect(session.ready).toBe(true)
  expect(session.error).toBe('')
})

it('does not reuse an earlier restoration across credential revisions', async () => {
  credentials.accept(sessionCredentials())
  let finish!: (value: { user: typeof user }) => void
  api.session.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const old = restoreSession()
  credentials.accept(sessionCredentials('c'))
  api.session.mockResolvedValueOnce({ user: { ...user, display_name: '新会话' } })
  await restoreSession()
  finish({ user: { ...user, display_name: '旧会话' } })
  await old
  expect(api.session).toHaveBeenCalledTimes(2)
  expect(session.user?.display_name).toBe('新会话')
})

it('rejects an authenticated session without school binding', async () => {
  credentials.accept(sessionCredentials())
  api.session.mockResolvedValueOnce({ user: { ...user, bound_school_id: null } })
  await expect(restoreSession()).rejects.toThrow('请重新登录并完成入驻')
  expect(credentials.token).toBe('')
  expect(session.user).toBeNull()
})

it('does not wait for an obsolete restore when an interactive login is already ready', async () => {
  credentials.accept(sessionCredentials())
  let finish!: (value: { user: typeof user }) => void
  api.session.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const pending = restoreSession()
  acceptLogin({ ...sessionCredentials('c'), state: 'ready', user })
  expect(requireLogin()).toBe(true)
  finish({ user: { ...user, display_name: '旧会话' } })
  await pending
  expect(session.user?.display_name).toBe(user.display_name)
})
