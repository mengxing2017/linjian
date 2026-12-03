import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { credentials } from '../src/app/credentials'
import { createSessionCoordinator } from '../src/app/session-renewal'
import { createCancellation } from '../src/shared/cancellation'
import {
  ApiError,
  type MiniappCredentials,
  type Transport,
  type TransportRequest,
} from '../src/features/identity/api/contract'

const user = {
  id: 'user',
  username: 'member',
  display_name: '成员',
  platform_admin: false,
  bound_school_id: 'school',
  grants: [],
}
function bundle(access = 'a', refresh = 'b', remaining = 60_000): MiniappCredentials {
  return {
    id: 'current',
    access_token: access.repeat(64),
    refresh_token: refresh.repeat(64),
    access_expires_at: new Date(Date.now() + remaining).toISOString(),
    refresh_idle_expires_at: new Date(Date.now() + 180 * 86400_000).toISOString(),
    family_expires_at: new Date(Date.now() + 365 * 86400_000).toISOString(),
    family_id: 'family',
    user,
  }
}
const request: TransportRequest = { path: '/api/v1/auth/session', method: 'GET', headers: {} }
const ok = { status: 200, headers: {}, body: {} }
const unauthorized = { status: 401, headers: {}, body: { errors: [{ code: 'unauthorized' }] } }
let storage: Map<string, unknown>
beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('uni', {
    setStorageSync: vi.fn((key, value) => storage.set(key, structuredClone(value))),
    getStorageSync: vi.fn((key) => storage.get(key)),
    removeStorageSync: vi.fn((key) => storage.delete(key)),
  })
  credentials.clear()
})
afterEach(() => vi.unstubAllGlobals())

it('cancels a page waiting for shared renewal without cancelling another page', async () => {
  credentials.accept(bundle())
  let finish!: (value: MiniappCredentials) => void
  const coordinator = createSessionCoordinator({ refresh: () => new Promise(resolve => { finish = resolve }), reauthenticate: vi.fn() })
  const signal = createCancellation()
  const send = vi.fn<Transport>().mockResolvedValue(ok)
  const transport = coordinator.transport(send)
  const cancelled = vi.fn(), succeeded = vi.fn()
  const first = transport({ ...request, signal: signal.signal }).then(succeeded, cancelled)
  const second = transport(request)
  signal.abort()
  for (let turn = 0; turn < 8; turn++) await Promise.resolve()
  const rejectedBeforeRenewal = cancelled.mock.calls.length
  finish(bundle('c', 'd', 7200_000))
  await Promise.all([first, second])
  expect(rejectedBeforeRenewal).toBe(1)
  expect(succeeded).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledOnce()
})

it('loads public branding and onboarding schools without waiting for an old account renewal', async () => {
  credentials.accept(bundle())
  let finish!: (value: MiniappCredentials) => void
  const coordinator = createSessionCoordinator({ refresh: () => new Promise(resolve => { finish = resolve }), reauthenticate: vi.fn() })
  const send = vi.fn<Transport>().mockResolvedValue(ok)
  const transport = coordinator.transport(send)
  const protectedRead = transport(request)
  const branding = transport({ ...request, path: '/api/v1/site-settings' })
  const schools = transport({ ...request, path: '/api/v1/onboarding/schools?query=校园&page=1' })
  for (let turn = 0; turn < 8; turn++) await Promise.resolve()
  const earlyPaths = send.mock.calls.map(([value]) => value.path)
  finish(bundle('c', 'd', 7200_000))
  await Promise.all([protectedRead, branding, schools])
  expect(earlyPaths).toEqual(['/api/v1/site-settings', '/api/v1/onboarding/schools?query=校园&page=1'])
})

it.each(['/api/v1/platform/site-settings', '/api/v1/school-directory?page=1', '/api/v1/legal-documents/privacy_policy/other', '/api/v1/auth/miniapp/cancellation-challenges'])(
  'still renews protected %s instead of treating a similar public path as authorization', async path => {
    credentials.accept(bundle())
    const refresh = vi.fn().mockResolvedValue(bundle('c', 'd', 7200_000))
    const send = vi.fn<Transport>().mockResolvedValue(ok)
    await createSessionCoordinator({ refresh, reauthenticate: vi.fn() }).transport(send)({ ...request, path })
    expect(refresh).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledOnce()
  },
)

it('ends a stalled reauthentication before HTTP and refuses its late result', async () => {
  vi.useFakeTimers()
  try {
    credentials.accept(bundle())
    let complete!: (value: MiniappCredentials) => void
    const reauthenticate = vi.fn(() => new Promise<MiniappCredentials>(resolve => { complete = resolve }))
    const coordinator = createSessionCoordinator({
      refresh: vi.fn().mockRejectedValue(new ApiError(401, 'refresh_expired', 'expired')),
      reauthenticate,
    }, { renewalTimeoutMs: 1000 })
    const failed = vi.fn()
    const pending = coordinator.ensure().catch(failed)
    await vi.advanceTimersByTimeAsync(1000)
    expect(failed).toHaveBeenCalledOnce()
    expect(failed.mock.calls[0][0]).toMatchObject({ code: 'session_renewal_timeout' })
    expect(credentials.token).toBe('a'.repeat(64))
    complete({ ...bundle('c', 'd', 7200_000), family_id: 'replacement' })
    await pending
    for (let turn = 0; turn < 8; turn++) await Promise.resolve()
    expect(credentials.token).toBe('a'.repeat(64))
    reauthenticate.mockResolvedValueOnce({ ...bundle('e', 'f', 7200_000), family_id: 'replacement' })
    await coordinator.ensure()
    expect(credentials.token).toBe('e'.repeat(64))
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('coalesces concurrent renewal and does not emit an identity change', async () => {
  credentials.accept(bundle())
  const epoch = credentials.revision
  const changed = vi.fn()
  const stop = credentials.subscribe(changed)
  const refresh = vi.fn().mockResolvedValue(bundle('c', 'd', 7200_000))
  const send = vi.fn<Transport>().mockResolvedValue(ok)
  const coordinator = createSessionCoordinator({ reauthenticate: vi.fn(), refresh })
  await Promise.all(Array.from({ length: 10 }, () => coordinator.transport(send)(request)))
  expect(refresh).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledTimes(10)
  expect(credentials.token).toBe('c'.repeat(64))
  expect(credentials.revision).toBe(epoch)
  expect(changed).not.toHaveBeenCalled()
  stop()
})

it('keeps the same persisted request key after response loss and process restore', async () => {
  credentials.accept(bundle())
  const refresh = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(0, 'network_error', 'offline'))
    .mockResolvedValueOnce(bundle('c', 'd', 7200_000))
  const coordinator = createSessionCoordinator({ reauthenticate: vi.fn(), refresh })
  await expect(coordinator.ensure()).rejects.toThrow('offline')
  const key = refresh.mock.calls[0][1]
  credentials.restore()
  await coordinator.ensure()
  expect(refresh.mock.calls[1].slice(0, 2)).toEqual(['b'.repeat(64), key])
  expect(credentials.token).toBe('c'.repeat(64))
})

it('rejects late refresh results after logout', async () => {
  credentials.accept(bundle())
  let complete!: (value: MiniappCredentials) => void
  const coordinator = createSessionCoordinator({
    reauthenticate: vi.fn(),
    refresh: () =>
      new Promise((resolve) => {
        complete = resolve
      }),
  })
  const pending = coordinator.ensure()
  credentials.clear()
  complete(bundle('c', 'd'))
  await expect(pending).rejects.toThrow('已取消')
  expect(credentials.token).toBe('')
})

it('does not refresh twice or clear new credentials for a late old-generation 401', async () => {
  credentials.accept(bundle('a', 'b', 7200_000))
  let complete!: (value: typeof unauthorized) => void
  const send = vi
    .fn<Transport>()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        }),
    )
    .mockResolvedValue(ok)
  const refresh = vi.fn().mockResolvedValue(bundle('c', 'd', 7200_000))
  const coordinator = createSessionCoordinator({ reauthenticate: vi.fn(), refresh })
  const pending = coordinator.transport(send)(request)
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  await coordinator.ensure(true)
  complete(unauthorized)
  await expect(pending).resolves.toEqual(ok)
  expect(refresh).toHaveBeenCalledOnce()
  expect(credentials.token).toBe('c'.repeat(64))
})

it.each(['session_revoked', 'refresh_reused', 'miniapp_user_banned'])(
  'terminates %s without a fallback login',
  async (code) => {
    credentials.accept(bundle())
    const coordinator = createSessionCoordinator({
      reauthenticate: vi.fn(),
      refresh: vi.fn().mockRejectedValue(new ApiError(401, code, code)),
    })
    await expect(coordinator.ensure()).rejects.toThrow(code)
    expect(credentials.refreshToken).toBe('')
  },
)

it.each([0, 429, 500, 503])(
  'preserves recovery credentials after transient HTTP %s failures',
  async (status) => {
    credentials.accept(bundle())
    const coordinator = createSessionCoordinator({
      reauthenticate: vi.fn(),
      refresh: vi.fn().mockRejectedValue(new ApiError(status, 'temporary', 'try again')),
    })
    await expect(coordinator.ensure()).rejects.toThrow('try again')
    expect(credentials.refreshToken).toBe('b'.repeat(64))
  },
)

it('clears recovery credentials when natural-expiry reauthentication is no longer allowed', async () => {
  credentials.accept(bundle())
  const reauthenticate = vi
    .fn()
    .mockRejectedValue(new ApiError(401, 'refresh_expired', 'recovery expired'))
  const coordinator = createSessionCoordinator({
    refresh: vi.fn().mockRejectedValue(new ApiError(401, 'refresh_expired', 'expired')),
    reauthenticate,
  })
  await expect(coordinator.ensure()).rejects.toThrow('recovery expired')
  expect(reauthenticate).toHaveBeenCalledOnce()
  expect(credentials.refreshToken).toBe('')
})

it('never replays an ambiguous failed write or a network timeout', async () => {
  credentials.accept(bundle('a', 'b', 7200_000))
  const coordinator = createSessionCoordinator({
    reauthenticate: vi.fn(),
    refresh: vi.fn().mockResolvedValue(bundle('c', 'd', 7200_000)),
  })
  const send = vi.fn<Transport>().mockResolvedValue(unauthorized)
  await coordinator.transport(send)({ ...request, method: 'POST' })
  expect(send).toHaveBeenCalledOnce()
  send.mockReset().mockRejectedValue(new ApiError(0, 'network_error', 'uncertain'))
  await expect(coordinator.transport(send)({ ...request, method: 'POST' })).rejects.toThrow(
    'uncertain',
  )
  expect(send).toHaveBeenCalledOnce()
})

it('replays a write once only when authentication explicitly failed before execution', async () => {
  credentials.accept(bundle('a', 'b', 7200_000))
  const coordinator = createSessionCoordinator({
    reauthenticate: vi.fn(),
    refresh: vi.fn().mockResolvedValue(bundle('c', 'd', 7200_000)),
  })
  const send = vi
    .fn<Transport>()
    .mockResolvedValueOnce({ ...unauthorized, body: { errors: [{ code: 'session_expired' }] } })
    .mockResolvedValue(ok)
  await expect(coordinator.transport(send)({ ...request, method: 'POST' })).resolves.toEqual(ok)
  expect(send).toHaveBeenCalledTimes(2)
})

it('does not send a request if persisting the pending rotation fails', async () => {
  credentials.accept(bundle())
  vi.mocked(uni.setStorageSync).mockImplementation(() => {
    throw new Error('storage full')
  })
  const refresh = vi.fn()
  const coordinator = createSessionCoordinator({ reauthenticate: vi.fn(), refresh })
  await expect(coordinator.ensure()).rejects.toThrow('storage full')
  expect(refresh).not.toHaveBeenCalled()
  expect(credentials.token).toBe('a'.repeat(64))
})

it('does not authenticate from a saved user and safely rejects malformed v2 storage', () => {
  credentials.accept(bundle())
  const saved = storage.get('linjian:miniapp:session:v2') as { credentials: MiniappCredentials }
  saved.credentials.refresh_token = ''
  credentials.restore()
  expect(credentials.token).toBe('')
})

it('silently reauthenticates only natural expiry and keeps the same confirmed identity', async () => {
  credentials.accept(bundle())
  const replacement = { ...bundle('c', 'd', 7200_000), family_id: 'replacement' }
  const reauthenticate = vi.fn().mockResolvedValue(replacement)
  const refresh = vi.fn().mockRejectedValue(new ApiError(401, 'refresh_expired', 'expired'))
  const epoch = credentials.revision
  const coordinator = createSessionCoordinator({ refresh, reauthenticate })
  await coordinator.ensure()
  expect(reauthenticate).toHaveBeenCalledOnce()
  expect(credentials.bundle?.family_id).toBe('replacement')
  expect(credentials.revision).toBe(epoch)
})

it('persists reauthentication mode so a lost response retries with a fresh WeChat code instead of the revoked refresh path', async () => {
  credentials.accept(bundle())
  const refresh = vi.fn().mockRejectedValue(new ApiError(401, 'refresh_expired', 'expired'))
  const reauthenticate = vi
    .fn()
    .mockRejectedValueOnce(new ApiError(0, 'network_error', 'lost response'))
    .mockResolvedValueOnce({ ...bundle('c', 'd', 7200_000), family_id: 'replacement' })
  const coordinator = createSessionCoordinator({ refresh, reauthenticate })
  await expect(coordinator.ensure()).rejects.toThrow('lost response')
  credentials.restore()
  await coordinator.ensure()
  expect(refresh).toHaveBeenCalledOnce()
  expect(reauthenticate.mock.calls[0].slice(0, 2)).toEqual(reauthenticate.mock.calls[1].slice(0, 2))
})

it.each(['session_revoked', 'refresh_reused', 'miniapp_user_banned'])(
  'never bypasses %s with WeChat reauthentication',
  async (code) => {
    credentials.accept(bundle())
    const reauthenticate = vi.fn()
    const coordinator = createSessionCoordinator({
      refresh: vi.fn().mockRejectedValue(new ApiError(401, code, code)),
      reauthenticate,
    })
    await expect(coordinator.ensure()).rejects.toThrow(code)
    expect(reauthenticate).not.toHaveBeenCalled()
  },
)

it('rejects a mismatched identity returned during reauthentication', async () => {
  credentials.accept(bundle())
  const coordinator = createSessionCoordinator({
    refresh: vi.fn().mockRejectedValue(new ApiError(401, 'refresh_expired', 'expired')),
    reauthenticate: vi.fn().mockResolvedValue({
      ...bundle('c', 'd'),
      family_id: 'replacement',
      user: { ...user, id: 'other' },
    }),
  })
  await expect(coordinator.ensure()).rejects.toThrow('续期身份不匹配')
  expect(credentials.token).toBe('a'.repeat(64))
})

it('clears credentials if a safe request is still unauthorized after renewal', async () => {
  credentials.accept(bundle('a', 'b', 7200_000))
  const refresh = vi.fn().mockResolvedValue(bundle('c', 'd', 7200_000))
  const coordinator = createSessionCoordinator({ reauthenticate: vi.fn(), refresh })
  const send = vi.fn<Transport>().mockResolvedValue(unauthorized)
  await expect(coordinator.transport(send)(request)).resolves.toEqual(unauthorized)
  expect(send).toHaveBeenCalledTimes(2)
  expect(refresh).toHaveBeenCalledOnce()
  expect(credentials.token).toBe('')
})

it.each(['cancellation-challenges', 'account-cancellations'])('renews the protected miniapp %s request before sending', async path => {
  credentials.accept(bundle())
  const refresh = vi.fn().mockResolvedValue(bundle('c', 'd', 7200_000))
  const send = vi.fn<Transport>().mockResolvedValue(ok)
  const coordinator = createSessionCoordinator({ refresh, reauthenticate: vi.fn() })
  await coordinator.transport(send)({ path: `/api/v1/auth/miniapp/${path}`, method: 'POST', headers: {} })
  expect(refresh).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledOnce()
})
it.each(['/api/v1/auth/miniapp/account-cancellations/status', '/api/v1/auth/miniapp/onboarding/avatar-assets'])('uses the capability %s without refreshing or altering the current session', async path => {
  credentials.accept(bundle())
  const token = credentials.token
  const refresh = vi.fn()
  const send = vi.fn<Transport>().mockResolvedValue(unauthorized)
  const coordinator = createSessionCoordinator({ refresh, reauthenticate: vi.fn() })
  await coordinator.transport(send)({ path, method: 'POST', headers: {} })
  expect(refresh).not.toHaveBeenCalled()
  expect(credentials.token).toBe(token)
})
it('does not replay cancellation writes when the network result is unknown', async () => {
  credentials.accept(bundle('a', 'b', 7200_000))
  const refresh = vi.fn()
  const send = vi.fn<Transport>().mockRejectedValue(new Error('timeout'))
  const coordinator = createSessionCoordinator({ refresh, reauthenticate: vi.fn() })
  await expect(coordinator.transport(send)({ path: '/api/v1/auth/miniapp/account-cancellations', method: 'POST', headers: {} })).rejects.toThrow('timeout')
  expect(send).toHaveBeenCalledOnce()
  expect(refresh).not.toHaveBeenCalled()
})

it('counts shared renewal against each caller deadline without cancelling another caller or clearing credentials', async () => {
  vi.useFakeTimers()
  try {
    credentials.accept(bundle())
    let complete!: (value: MiniappCredentials) => void
    const refresh = vi.fn(() => new Promise<MiniappCredentials>(resolve => { complete = resolve }))
    const coordinator = createSessionCoordinator({ refresh, reauthenticate: vi.fn() })
    const send = vi.fn<Transport>().mockResolvedValue(ok)
    const short = coordinator.transport(send)({ ...request, timeoutMs: 200 })
    const expired = expect(short).rejects.toMatchObject({ code: 'network_timeout' })
    const long = coordinator.transport(send)({ ...request, timeoutMs: 1000 })
    await vi.advanceTimersByTimeAsync(200)
    await expired
    expect(credentials.token).toBe('a'.repeat(64))
    expect(refresh).toHaveBeenCalledOnce()
    expect(send).not.toHaveBeenCalled()
    complete(bundle('c', 'd', 7200_000))
    await long
    expect(send).toHaveBeenCalledOnce()
    expect(credentials.token).toBe('c'.repeat(64))
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('uses the remaining deadline after renewal instead of restarting the network budget', async () => {
  vi.useFakeTimers()
  try {
    credentials.accept(bundle())
    const refresh = vi.fn(() => new Promise<MiniappCredentials>(resolve => setTimeout(() => resolve(bundle('c', 'd', 7200_000)), 400)))
    const coordinator = createSessionCoordinator({ refresh, reauthenticate: vi.fn() })
    const send = vi.fn<Transport>().mockImplementation(() => new Promise(() => {}))
    const pending = coordinator.transport(send)({ ...request, timeoutMs: 1000 })
    const expired = expect(pending).rejects.toMatchObject({ code: 'network_timeout' })
    await vi.advanceTimersByTimeAsync(400)
    expect(send.mock.calls[0][0].timeoutMs).toBe(600)
    await vi.advanceTimersByTimeAsync(600)
    await expired
    expect(send.mock.calls[0][0].signal?.aborted).toBe(true)
    expect(credentials.token).toBe('c'.repeat(64))
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('does not grant its one safe 401 replay a new request deadline', async () => {
  vi.useFakeTimers()
  try {
    credentials.accept(bundle('a', 'b', 7200_000))
    const refresh = vi.fn(() => new Promise<MiniappCredentials>(resolve => setTimeout(() => resolve(bundle('c', 'd', 7200_000)), 400)))
    const coordinator = createSessionCoordinator({ refresh, reauthenticate: vi.fn() })
    const send = vi.fn<Transport>()
      .mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({ ...unauthorized, body: { errors: [{ code: 'session_expired' }] } }), 400)))
      .mockImplementationOnce(() => new Promise(() => {}))
    const pending = coordinator.transport(send)({ ...request, method: 'POST', timeoutMs: 1000 })
    const expired = expect(pending).rejects.toMatchObject({ code: 'network_timeout' })
    await vi.advanceTimersByTimeAsync(800)
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0].timeoutMs).toBe(200)
    await vi.advanceTimersByTimeAsync(200)
    await expired
    expect(credentials.token).toBe('c'.repeat(64))
    expect(refresh).toHaveBeenCalledOnce()
  } finally { vi.useRealTimers() }
})
