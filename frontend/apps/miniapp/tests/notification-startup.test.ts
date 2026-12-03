import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, watch } from 'vue'
vi.mock('../src/features/identity/session', async () => {
  const { reactive } = await import('vue')
  return { session: reactive({ user: null }) }
})
vi.mock('../src/features/school-context/context', async () => {
  const { reactive } = await import('vue')
  const schoolContext = reactive({ id: '', generation: 0 })
  return { schoolContext, scopeKey: () => `0:${schoolContext.generation}:${schoolContext.id}` }
})
vi.mock('../src/app/credentials', () => ({ credentials: { revision: 0 } }))
vi.mock('../src/shared/use-page', () => ({ handlePageError: vi.fn() }))
vi.mock('../src/features/community/api', () => ({ accountNotificationsApi: { summary: vi.fn() } }))
import { notificationSummary } from '../src/features/community/notification-state'
import { session } from '../src/features/identity/session'
import { schoolContext, scopeKey } from '../src/features/school-context/context'
import { accountNotificationsApi } from '../src/features/community/api'
import { credentials } from '../src/app/credentials'
afterEach(() => notificationSummary.pause())
it('retains one account read when school initialization completes, but invalidates real scope changes', async () => {
  let finish!: (value: { unread_count: number }) => void
  let signal: { aborted: boolean } | undefined
  vi.mocked(accountNotificationsApi.summary).mockImplementationOnce(value => {
    signal = value
    return new Promise(resolve => { finish = resolve as typeof finish })
  }).mockResolvedValue({ unread_count: 2 } as Awaited<ReturnType<typeof accountNotificationsApi.summary>>)
  const watchers = effectScope()
  watchers.run(() => {
    watch(() => [scopeKey(), session.user?.id], () => notificationSummary.sync(), { flush: 'sync' })
    watch(() => [session.user?.id, schoolContext.id], () => { void notificationSummary.refresh() })
  })
  try {
    session.user = { id: 'user', bound_school_id: 'school' } as NonNullable<typeof session.user>
    await nextTick(); await Promise.resolve()
    schoolContext.id = 'school'
    await nextTick(); await Promise.resolve()
    expect(accountNotificationsApi.summary).toHaveBeenCalledOnce()
    expect(signal?.aborted).toBe(false)
    finish({ unread_count: 4 })
    await notificationSummary.refresh()
    expect(notificationSummary.state.count).toBe(4)
    schoolContext.generation++
    expect(notificationSummary.state.count).toBeUndefined()
    await notificationSummary.refresh()
    expect(notificationSummary.state.count).toBe(2)
    expect(accountNotificationsApi.summary).toHaveBeenCalledTimes(2)
    Object.assign(credentials, { revision: 1 })
    notificationSummary.sync()
    expect(notificationSummary.state.count).toBeUndefined()
    await notificationSummary.refresh()
    expect(accountNotificationsApi.summary).toHaveBeenCalledTimes(3)
  } finally { watchers.stop() }
})
