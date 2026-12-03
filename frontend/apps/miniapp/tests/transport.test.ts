import { sessionCredentials } from './session-credentials'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createUniTransport, trustedOrigin } from '../src/app/transport'
import { ApiError, createClient } from '../src/features/identity/api/contract'
import { credentials } from '../src/app/credentials'
import { createNotificationSummary } from '../src/features/community/notification-summary'
import { createHotPosts } from '../src/features/community/use-hot-posts'
import { createCancellation } from '../src/shared/cancellation'
const uniMock = {
  getStorageSync: vi.fn(),
  setStorageSync: vi.fn(),
  removeStorageSync: vi.fn(),
  request: vi.fn(),
}
beforeEach(() => {
  vi.stubGlobal('uni', uniMock)
  credentials.clear()
  uniMock.request.mockReset()
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it.each(['home-menu', 'hot-posts', 'post-summaries'])('ends a frozen %s request even when the platform emits no callbacks', async endpoint => {
  vi.useFakeTimers()
  try {
    const abort = vi.fn()
    uniMock.request.mockReturnValue({ abort })
    const transport = createUniTransport('https://api.example.com')
    const signal = createCancellation()
    const remove = vi.spyOn(signal.signal, 'removeEventListener')
    const pending = transport({ path: `/api/v1/schools/s/${endpoint}`, method: 'GET', headers: {}, signal: signal.signal })
    const failure = expect(pending).rejects.toMatchObject({ code: 'network_timeout' })
    await vi.advanceTimersByTimeAsync(15000)
    await failure
    expect(abort).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    // Late callbacks and scope changes must not parse data or abort twice.
    uniMock.request.mock.calls[0][0].success({ statusCode: 200, header: {}, data: 'invalid json' })
    uniMock.request.mock.calls[0][0].complete()
    signal.abort()
    credentials.clear()
    expect(abort).toHaveBeenCalledOnce()
    const retry = transport({ path: `/api/v1/schools/s/${endpoint}`, method: 'GET', headers: {} })
    uniMock.request.mock.calls[1][0].success({ statusCode: 200, header: {}, data: '{}' })
    await expect(retry).resolves.toMatchObject({ status: 200 })
    // Cleanup cannot depend on complete(), which can also be missing.
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})

it('releases hot-posts loading on a missing network callback and cancels the next read on hide', async () => {
  vi.useFakeTimers()
  try {
    const abort = vi.fn()
    uniMock.request.mockReturnValue({ abort })
    const client = createClient(createUniTransport('https://api.example.com'))
    const failure = vi.fn()
    const board = createHotPosts({
      scope: () => ({ key: 'account:s', school: 's' }), failure, navigate: vi.fn(),
      read: (_school, _query, signal) => client.requestResource('/api/v1/schools/s/hot-posts', 'GET', undefined, signal),
    })
    const initial = board.show()
    await vi.advanceTimersByTimeAsync(15000)
    await initial
    expect(board.loading.value).toBe(false)
    expect(failure).toHaveBeenCalledOnce()
    expect(abort).toHaveBeenCalledOnce()
    // Polling stays serial, with the existing minute interval after completion.
    expect(uniMock.request).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(60000)
    expect(uniMock.request).toHaveBeenCalledTimes(2)
    board.hide()
    await Promise.resolve()
    expect(abort).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    board.dispose()
  } finally { vi.useRealTimers() }
})
it('budgets binary requests across transport instances without blocking JSON', async () => {
  uniMock.request.mockImplementation(() => ({ abort: vi.fn() }))
  const firstTransport = createUniTransport('https://api.example.com')
  const secondTransport = createUniTransport('https://api.example.com')
  const request = { path: '/api/v1/schools/s/media/id', method: 'GET', headers: {}, binary: true }
  const pending = [firstTransport(request), secondTransport(request), firstTransport(request)]
  const json = secondTransport({ ...request, binary: false })
  expect(uniMock.request).toHaveBeenCalledTimes(3)
  uniMock.request.mock.calls[2][0].success({ statusCode: 200, header: {}, data: '{}' })
  uniMock.request.mock.calls[2][0].complete()
  await json
  uniMock.request.mock.calls[0][0].success({
    statusCode: 200,
    header: {},
    data: new ArrayBuffer(1),
  })
  uniMock.request.mock.calls[0][0].complete()
  await pending[0]
  expect(uniMock.request).toHaveBeenCalledTimes(4)
  for (const index of [1, 3]) {
    uniMock.request.mock.calls[index][0].success({
      statusCode: 200,
      header: {},
      data: new ArrayBuffer(1),
    })
    uniMock.request.mock.calls[index][0].complete()
  }
  await Promise.all(pending)
})
it('rejects active and queued downloads immediately when credentials change', async () => {
  const abort = vi.fn()
  uniMock.request.mockImplementation(() => ({ abort }))
  credentials.accept(sessionCredentials())
  const transport = createUniTransport('https://api.example.com')
  const request = { path: '/api/v1/schools/s/media/id', method: 'GET', headers: {}, binary: true }
  const completed = Promise.allSettled([transport(request), transport(request), transport(request)])
  credentials.accept(sessionCredentials('c'))
  expect((await completed).every((result) => result.status === 'rejected')).toBe(true)
  expect(uniMock.request).toHaveBeenCalledTimes(2)
  expect(abort).toHaveBeenCalledTimes(2)
})

it('counts time spent queued against the network timeout budget', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
  uniMock.request.mockImplementation(() => ({ abort: vi.fn() }))
  const transport = createUniTransport('https://api.example.com')
  const request = { path: '/api/v1/schools/s/media/id', method: 'GET', headers: {}, binary: true, timeoutMs: 15000 }
  const pending = [transport(request), transport(request), transport(request)]
  clock.mockReturnValue(6000)
  const first = uniMock.request.mock.calls[0][0]
  first.success({ statusCode: 200, header: {}, data: new ArrayBuffer(1) }); first.complete()
  await pending[0]
  expect(uniMock.request.mock.calls[2][0].timeout).toBe(10000)
  for (const index of [1, 2]) {
    const task = uniMock.request.mock.calls[index][0]
    task.success({ statusCode: 200, header: {}, data: new ArrayBuffer(1) }); task.complete()
  }
  await Promise.all(pending)
})
it('only allows a configured HTTPS origin', () => {
  for (const value of [
    'http://example.com',
    'https://user:secret@example.com',
    'https://example.com/path',
    '//example.com',
  ])
    expect(() => trustedOrigin(value)).toThrow()
  expect(trustedOrigin('https://api.example.com')).toBe('https://api.example.com')
  expect(trustedOrigin('https://api.example.com/')).toBe('https://api.example.com')
})
it('reports missing or malformed API origins as configuration errors', () => {
  for (const [value, code] of [
    ['', 'api_origin_missing'],
    ['http://127.0.0.1:8080', 'api_origin_invalid'],
  ] as const) {
    try {
      trustedOrigin(value)
      throw new Error('expected trustedOrigin to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError)
      expect((error as ApiError).code).toBe(code)
    }
  }
  expect(() => trustedOrigin('')).toThrow('未配置 VITE_LINJIAN_API_BASE_URL')
  expect(() => trustedOrigin('http://127.0.0.1:8080')).toThrow('HTTPS origin')
})
it('surfaces the platform request failure reason', async () => {
  uniMock.request.mockImplementation((options) => {
    queueMicrotask(() => {
      options.fail({ errMsg: 'request:fail url not in domain list' })
      options.complete()
    })
    return { abort: vi.fn() }
  })
  await expect(
    createUniTransport('https://api.example.com')({
      path: '/api/v1/auth/session',
      method: 'GET',
      headers: {},
    }),
  ).rejects.toThrow('url not in domain list')
})
it('adds only miniapp credentials and preserves raw bytes and HTTP failure status', async () => {
  credentials.accept(sessionCredentials())
  const bytes = new Uint8Array([0, 255, 137, 80]).buffer
  uniMock.request.mockImplementation((options) => {
    queueMicrotask(() => {
      options.success({
        statusCode: 403,
        header: { 'Content-Type': 'application/vnd.api+json' },
        data: '{"errors":[{"code":"forbidden"}]}',
      })
      options.complete()
    })
    return { abort: vi.fn() }
  })
  const result = await createUniTransport('https://api.example.com')({
    path: '/api/v1/schools/s/media',
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: bytes,
  })
  const call = uniMock.request.mock.calls[0][0]
  expect(call.url).toBe('https://api.example.com/api/v1/schools/s/media')
  expect(call.header).toMatchObject({ Authorization: `Bearer ${'a'.repeat(64)}` })
  expect(call.header).not.toHaveProperty('Cookie')
  expect(call.header).not.toHaveProperty('X-CSRF-Token')
  expect(call.data).toBe(bytes)
  expect(result.status).toBe(403)
})
it('cancels pending requests and rejects late responses after credentials change', async () => {
  let options: Record<string, (result?: unknown) => void> = {}
  const abort = vi.fn()
  uniMock.request.mockImplementation((value) => {
    options = value
    return { abort }
  })
  credentials.accept(sessionCredentials())
  const pending = createUniTransport('https://api.example.com')({
    path: '/api/v1/auth/session',
    method: 'GET',
    headers: {},
  })
  credentials.accept(sessionCredentials('c'))
  expect(abort).toHaveBeenCalledOnce()
  options.success({ statusCode: 200, header: {}, data: '{}' })
  await expect(pending).rejects.toThrow('会话已更新')
  options.complete()
})
it('aborts the real uni notification-summary task at the badge deadline before allowing retry', async () => {
  vi.useFakeTimers()
  try {
    const abort = vi.fn()
    uniMock.request.mockImplementation(options => ({ abort: () => {
      abort()
      options.fail({ errMsg: 'request:fail abort' })
      options.complete()
    } }))
    const client = createClient(createUniTransport('https://api.example.com'))
    const store = createNotificationSummary({
      scope: () => ({ key: 'account', school: '' }),
      read: (_school, signal) => client.requestResource<{ unread_count: number }>('/api/v1/miniapp/notification-summary', 'GET', undefined, signal),
      failure: vi.fn(), timeoutMs: 1000,
    })
    const first = store.refresh()
    await vi.advanceTimersByTimeAsync(1000)
    await first
    expect(abort).toHaveBeenCalledOnce()
    expect(store.state.error).toContain('超时')
    await store.refresh()
    expect(uniMock.request).toHaveBeenCalledOnce()
    const second = store.refresh(true)
    await Promise.resolve()
    expect(uniMock.request).toHaveBeenCalledTimes(2)
    store.pause()
    await second
    expect(abort).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})
it('leaves authentication decisions to the session coordinator on 401', async () => {
  credentials.accept(sessionCredentials())
  uniMock.request.mockImplementation((options) => {
    queueMicrotask(() => {
      options.success({ statusCode: 401, header: {}, data: '{"errors":[{"code":"unauthorized"}]}' })
      options.complete()
    })
    return { abort: vi.fn() }
  })
  expect(
    (
      await createUniTransport('https://api.example.com')({
        path: '/api/v1/auth/session',
        method: 'GET',
        headers: {},
      })
    ).status,
  ).toBe(401)
  expect(credentials.token).toBe('a'.repeat(64))
})

it('decodes structured errors returned by binary media requests', async () => {
  credentials.accept(sessionCredentials())
  uniMock.request.mockImplementation((options) => {
    queueMicrotask(() => {
      options.success({
        statusCode: 403,
        header: {},
        data: new TextEncoder().encode(
          JSON.stringify({ errors: [{ code: 'forbidden', detail: '学校权限已撤销' }] }),
        ).buffer,
      })
      options.complete()
    })
    return { abort: vi.fn() }
  })
  const result = await createUniTransport('https://api.example.com')({
    path: '/api/v1/schools/s/media/m',
    method: 'GET',
    headers: {},
    binary: true,
  })
  expect(result.body).toEqual({ errors: [{ code: 'forbidden', detail: '学校权限已撤销' }] })
  expect(credentials.token).toBe('a'.repeat(64))
})
it('preserves a controlled ban reason for the session coordinator', async () => {
  credentials.accept(sessionCredentials())
  uniMock.request.mockImplementation((options) => {
    queueMicrotask(() => {
      options.success({
        statusCode: 403,
        header: {},
        data: '{"errors":[{"code":"miniapp_user_banned","detail":"账号已封禁，请联系学校管理员"}]}',
      })
      options.complete()
    })
    return { abort: vi.fn() }
  })
  const result = await createUniTransport('https://api.example.com')({
    path: '/api/v1/auth/session',
    method: 'GET',
    headers: {},
  })
  expect(credentials.token).toBe('a'.repeat(64))
  expect(result.body).toEqual({
    errors: [{ code: 'miniapp_user_banned', detail: '账号已封禁，请联系学校管理员' }],
  })
})

it('does not attach the current account bearer to an old cancellation status capability', async () => {
  credentials.accept(sessionCredentials())
  uniMock.request.mockImplementation(() => ({ abort: vi.fn() }))
  const pending = createUniTransport('https://api.example.com')({ path: '/api/v1/auth/miniapp/account-cancellations/status', method: 'POST', headers: {} })
  const call = uniMock.request.mock.calls[0][0]
  expect(call.header.Authorization).toBeUndefined()
  call.success({ statusCode: 200, header: {}, data: '{}' }); call.complete()
  await pending
})

it('keeps registration avatar uploads scoped to the ticket without attaching an unrelated login token', async () => {
  credentials.accept(sessionCredentials())
  uniMock.request.mockImplementation(() => ({ abort: vi.fn() }))
  const transport = createUniTransport('https://api.example.com')
  const bytes = new ArrayBuffer(8)
  const pending = transport({
    path: '/api/v1/auth/miniapp/onboarding/avatar-assets', method: 'POST', body: bytes,
    headers: { 'X-Linjian-Onboarding-Ticket': 'ticket', 'Idempotency-Key': 'key' },
  })
  const sent = uniMock.request.mock.calls[0][0]
  expect(sent.header).not.toHaveProperty('Authorization')
  expect(sent.header['X-Linjian-Onboarding-Ticket']).toBe('ticket')
  expect(sent.data).toBe(bytes)
  sent.success({ statusCode: 200, header: {}, data: '{}' }); sent.complete()
  await pending
})
