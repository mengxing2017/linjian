import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { EffectiveService } from '../src/features/operations/api'
import { createServiceNavigation } from '../src/features/operations/service-navigation'

const env = vi.hoisted(() => ({ scope: 'scope', detail: vi.fn(), execute: vi.fn(), click: vi.fn(), outcome: vi.fn() }))
vi.mock('../src/features/school-context/context', () => ({ scopeKey: () => env.scope, schoolContext: { id: 'school' } }))
vi.mock('../src/features/identity/api', () => ({ ApiError: class extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message) } } }))
vi.mock('../src/features/operations/api', () => ({ serviceApi: { detail: env.detail } }))
vi.mock('../src/features/operations/service-actions', () => ({ executeServiceChannel: env.execute }))
vi.mock('../src/features/operations/service-metrics', () => ({ sendServiceEvent: env.click, sendServiceOutcome: env.outcome }))

const item: EffectiveService = {
  id: 'service', school_id: null, title: '圈圈', subtitle: '', badge: '', icon: 'school', featured: true, sort_order: 0,
  starts_at: null, ends_at: null, action: { kind: 'external', version_id: 'version', channel: 'primary' },
  destination: null, promoted: false, disclosure: null, revision: 1, override_revision: 0,
}
const detail: EffectiveService = { ...item, destination: { key: 'primary', label: '打开小程序', action: { kind: 'mini_program', short_link: 'mp://FixtureToken' } } }

beforeEach(() => {
  vi.clearAllMocks()
  env.scope = 'scope'
  env.detail.mockResolvedValue(detail)
  env.click.mockResolvedValue(true)
})
afterEach(() => vi.useRealTimers())

it('launches a prefetched target synchronously and records a quiet cancellation', async () => {
  const navigation = createServiceNavigation('more_services', () => 'cycle', vi.fn())
  navigation.prefetch(item)
  await Promise.resolve()
  navigation.open(item)
  navigation.open(item)
  expect(env.execute).toHaveBeenCalledTimes(1)
  expect(env.click).toHaveBeenCalledWith('school', expect.objectContaining({ placement: 'more_services', channel: 'primary', target_version_id: 'version' }))
  env.execute.mock.calls[0][2]('cancel')
  expect(navigation.panel.value).toBeUndefined()
  expect(env.outcome).toHaveBeenCalledWith('school', 'scope', expect.any(Promise), expect.objectContaining({ outcome: 'cancel' }))
})

it('waits for a new tap on the cold path and validates the target after expiration', async () => {
  vi.useFakeTimers()
  const navigation = createServiceNavigation('home_shortcut', () => 'cycle', vi.fn())
  navigation.open(item)
  expect(navigation.panel.value?.phase).toBe('loading')
  await vi.advanceTimersByTimeAsync(0)
  expect(navigation.panel.value?.phase).toBe('ready')
  expect(env.execute).not.toHaveBeenCalled()
  navigation.open(item)
  env.execute.mock.calls[0][2]('cancel')
  await vi.advanceTimersByTimeAsync(60_000)
  env.detail.mockResolvedValueOnce({ ...detail, action: { kind: 'external', channel: 'primary', version_id: 'changed' } })
  navigation.open(item)
  await vi.advanceTimersByTimeAsync(0)
  expect(navigation.panel.value?.phase).toBe('unavailable')
  expect(env.execute).toHaveBeenCalledTimes(1)
})

it('discards pending navigation on a scope change and refetches after a failure', async () => {
  const navigation = createServiceNavigation('more_services', () => 'cycle', vi.fn())
  navigation.open(item)
  navigation.reset()
  env.scope = 'other-scope'
  await vi.waitFor(() => expect(navigation.panel.value).toBeUndefined())
  expect(env.execute).not.toHaveBeenCalled()
  navigation.open(item)
  await vi.waitFor(() => expect(navigation.panel.value?.phase).toBe('ready'))
  navigation.open(item)
  env.execute.mock.calls[0][2]('fail')
  expect(navigation.panel.value?.phase).toBe('failed')
  navigation.open(item)
  await vi.waitFor(() => expect(navigation.panel.value?.phase).toBe('ready'))
  expect(env.detail).toHaveBeenCalledTimes(3)
})
