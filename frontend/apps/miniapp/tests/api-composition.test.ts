import { afterEach, expect, it, vi } from 'vitest'
import { client } from '../src/app/api'
import { createClient } from '../src/features/identity/api/contract'
import { client as identityClient, identityApi } from '../src/features/identity/api'
import { communityApi, homeMenuApi } from '../src/features/community/api'
import { schoolsApi } from '../src/features/school-context/api'
import { operationsApi, serviceApi } from '../src/features/operations/api'
import { mediaApi } from '../src/features/media/api'
import { miniappUserApi } from '../src/features/miniapp-users/api'
import { statisticsApi } from '../src/features/statistics/api'
import { feedbackApi } from '../src/pages/user/features/feedback/api'
import { credentials } from '../src/app/credentials'
import { sessionCredentials } from './session-credentials'

const composition = vi.hoisted(() => ({ count: 0 }))
const send = vi.hoisted(() => vi.fn())
vi.mock('../src/features/identity/api/contract', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/features/identity/api/contract')>()
  return {
    ...original,
    createClient: vi.fn((transport: Parameters<typeof original.createClient>[0]) => {
      composition.count++
      return original.createClient(transport)
    }),
  }
})
vi.mock('../src/app/transport', () => ({
  createUniTransport: vi.fn(() => send),
}))

afterEach(() => vi.restoreAllMocks())

it('creates one application client and preserves the identity alias', () => {
  expect(vi.isMockFunction(createClient)).toBe(true)
  expect(composition.count).toBe(1)
  expect(identityClient).toBe(client)
})

it('does not expose school lists or direct school binding to the miniapp', () => {
  expect(schoolsApi).not.toHaveProperty('list')
  expect(schoolsApi).not.toHaveProperty('bind')
  expect(identityApi).not.toHaveProperty('logout')
  expect(identityApi).not.toHaveProperty('profile')
})

it('all feature APIs delegate to the same application client', async () => {
  const request = vi.spyOn(client, 'requestResource').mockResolvedValue(null)
  await identityApi.logoutMiniapp('refresh-token')
  await communityApi.react('school', 'post', 'like', true)
  await schoolsApi.detail('school')
  await operationsApi.event('school', {
    event_id: 'event',
    resource_id: 'resource',
    event_type: 'click',
    display_cycle: 'cycle',
    occurred_at: '2026-11-21T00:00:00Z',
  })
  await homeMenuApi.settings('school', { latest_label: '最新', latest_visible: true, revision: 1 })
  await mediaApi.lease('school', 'draft', [])
  await miniappUserApi.profile()
  await statisticsApi.activity({ event_id: 'event', kind: 'feed_open', school_id: 'school' })
  await feedbackApi.submit('school', {
    feedback_type: 'other',
    content: 'feedback',
    contact: '',
    images: [],
    submission_key: 'key',
  })
  await serviceApi.options('school')
  await homeMenuApi.public('school')
  expect(request).toHaveBeenCalledTimes(11)
  expect(request.mock.calls.map((call) => call[0])).toEqual([
    '/api/v1/auth/miniapp/logout',
    '/api/v1/schools/school/posts/post/reactions/like',
    '/api/v1/schools/school',
    '/api/v1/schools/school/operation-events',
    '/api/v1/schools/school/home-menu-settings',
    '/api/v1/schools/school/media-draft-leases/draft',
    '/api/v1/miniapp/profile',
    '/api/v1/miniapp/activity-events',
    '/api/v1/schools/school/feedback',
    '/api/v1/schools/school/operation-service-target-options',
    '/api/v1/schools/school/home-menu',
  ])
})

it('automatically uses fresh WeChat identity on natural expiry without feature configuration', async () => {
  vi.stubGlobal('uni', {
    setStorageSync: vi.fn(),
    removeStorageSync: vi.fn(),
    login: vi.fn().mockResolvedValue({ code: 'fresh-code' }),
  })
  const initial = sessionCredentials()
  const next = {
    ...sessionCredentials('c'),
    refresh_token: 'd'.repeat(64),
    family_id: 'next-family',
  }
  const { id, ...attributes } = next
  const headers = { 'content-type': 'application/vnd.api+json' }
  credentials.accept({ ...initial, access_expires_at: new Date(0).toISOString() })
  send
    .mockResolvedValueOnce({
      status: 401,
      headers,
      body: { errors: [{ code: 'refresh_expired', detail: 'expired' }] },
    })
    .mockResolvedValueOnce({
      status: 200,
      headers,
      body: { data: { type: 'sessions', id, attributes } },
    })
    .mockResolvedValueOnce({
      status: 200,
      headers,
      body: { data: { type: 'sessions', id, attributes: { user: next.user, csrf: '' } } },
    })
  try {
    expect((await identityApi.session()).user).toEqual(next.user)
    expect(uni.login).toHaveBeenCalledExactlyOnceWith({ provider: 'weixin' })
    expect(send.mock.calls.map(([request]) => request.path)).toEqual([
      '/api/v1/auth/miniapp/refresh',
      '/api/v1/auth/miniapp/reauthenticate',
      '/api/v1/auth/session',
    ])
    expect(JSON.parse(send.mock.calls[1][0].body).data.attributes).toEqual({
      refresh_token: initial.refresh_token,
      request_key: JSON.parse(send.mock.calls[0][0].body).data.attributes.request_key,
      code: 'fresh-code',
    })
    expect(credentials.bundle?.family_id).toBe('next-family')
  } finally {
    credentials.clear()
    send.mockReset()
    vi.unstubAllGlobals()
  }
})

it('unblocks all homepage reads after a stalled WeChat renewal and keeps public settings independent', async () => {
  vi.useFakeTimers()
  let late!: (value: { code: string }) => void
  vi.stubGlobal('uni', {
    setStorageSync: vi.fn(), removeStorageSync: vi.fn(),
    login: vi.fn().mockReturnValueOnce(new Promise(resolve => { late = resolve })).mockResolvedValue({ code: 'retry-code' }),
  })
  const next = { ...sessionCredentials('c'), refresh_token: 'd'.repeat(64), family_id: 'next-family' }
  const { id, ...attributes } = next
  const headers = { 'content-type': 'application/vnd.api+json' }
  credentials.accept({ ...sessionCredentials(), access_expires_at: new Date(0).toISOString() })
  send.mockImplementation(async request => {
    if (request.path === '/api/v1/auth/miniapp/refresh') return { status: 401, headers, body: { errors: [{ code: 'refresh_expired' }] } }
    if (request.path === '/api/v1/site-settings') return { status: 200, headers, body: { data: null } }
    if (request.path === '/api/v1/auth/miniapp/reauthenticate') return { status: 200, headers, body: { data: { type: 'sessions', id, attributes } } }
    if (request.path === '/api/v1/schools/s/home-menu') return { status: 200, headers, body: { data: { type: 'home-menu', id: 's', attributes: { tags: [], settings: { latest_label: '最新', latest_visible: true } } } } }
    throw new Error('business request must not precede completed authentication')
  })
  try {
    const blocked = Promise.allSettled([communityApi.postSummaries('s'), homeMenuApi.public('s'), communityApi.hotPosts('s')])
    await expect(client.requestResource('/api/v1/site-settings')).resolves.toBeNull()
    await vi.advanceTimersByTimeAsync(10000)
    const results = await blocked
    expect(results.every(result => result.status === 'rejected' && result.reason.code === 'wechat_login_timeout')).toBe(true)
    expect(uni.login).toHaveBeenCalledOnce()
    expect(send.mock.calls.map(([value]) => value.path)).not.toContain('/api/v1/auth/miniapp/reauthenticate')
    late({ code: 'late-code' })
    for (let turn = 0; turn < 8; turn++) await Promise.resolve()
    expect(credentials.token).toBe('a'.repeat(64))
    expect((await homeMenuApi.public('s')).tags).toEqual([])
    const refresh = send.mock.calls.find(([value]) => value.path.endsWith('/refresh'))![0]
    const reauth = send.mock.calls.find(([value]) => value.path.endsWith('/reauthenticate'))![0]
    expect(JSON.parse(reauth.body).data.attributes.request_key).toBe(JSON.parse(refresh.body).data.attributes.request_key)
    expect(uni.login).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    credentials.clear(); send.mockReset(); vi.unstubAllGlobals(); vi.useRealTimers()
  }
})
