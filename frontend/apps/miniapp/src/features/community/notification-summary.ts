import { reactive } from 'vue'
import type { NotificationSummary } from './api'

interface SummaryScope { key: string; school: string }
export function notificationBadge(count: number | undefined) {
  return count !== undefined && Number.isSafeInteger(count) && count > 0 ? (count > 99 ? '99+' : String(count)) : ''
}
export function createNotificationSummary(options: {
  scope: () => SummaryScope | undefined
  read: (school: string) => Promise<Pick<NotificationSummary, 'unread_count'>>
  failure: (error: unknown) => void
  now?: () => number
}) {
  const state = reactive({ count: undefined as number | undefined, busy: false, error: '' })
  const now = options.now ?? Date.now
  let scope: SummaryScope | undefined
  let generation = 0, mutation = 0, validatedAt: number | undefined, pending = false
  let flight: Promise<void> | undefined
  function sync() {
    const next = options.scope()
    if (next?.key !== scope?.key) {
      generation++
      scope = next
      state.count = undefined
      state.error = ''
      state.busy = false
      validatedAt = undefined
      pending = false
      flight = undefined
    }
    return scope
  }
  function refresh(force = false): Promise<void> {
    const active = sync()
    if (!active) return Promise.resolve()
    if (force) pending = true
    if (flight) return flight
    if (!force && validatedAt !== undefined && now() - validatedAt < 30_000) return Promise.resolve()
    pending = true
    const turn = generation
    state.busy = true
    const operation = (async () => {
      // Coalesce one follow-up read; repeated invalidation must not keep a flight alive forever.
      for (let pass = 0; pass < 2 && pending && turn === generation; pass++) {
        pending = false
        const version = mutation
        try {
          const result = await options.read(active.school)
          sync()
          if (turn === generation && version === mutation) {
            state.count = result.unread_count
            state.error = ''
            validatedAt = now()
          }
        } catch (error) {
          sync()
          if (turn === generation && version === mutation) {
            validatedAt = undefined
            state.error = error instanceof Error ? error.message : '未读数量暂未更新，请下拉刷新重试'
            options.failure(error)
          }
        }
      }
      if (turn === generation && pending) validatedAt = undefined
    })()
    flight = operation
    void operation.finally(() => {
      if (flight === operation) { flight = undefined; state.busy = false }
    })
    return operation
  }
  function invalidate() {
    sync()
    mutation++
    validatedAt = undefined
    return refresh(true)
  }
  return { state, sync, refresh, invalidate }
}
