import { reactive } from 'vue'
import type { Cancellation, NotificationSummary } from './api'
import { createCancellation } from '../../shared/cancellation'
import { contentPreferenceVersion } from './post-invalidations'

interface SummaryScope { key: string; school: string }
export function notificationBadge(count: number | undefined) {
  return count !== undefined && Number.isSafeInteger(count) && count > 0 ? (count > 99 ? '99+' : String(count)) : ''
}
export function createNotificationSummary(options: {
  scope: () => SummaryScope | undefined
  read: (school: string, signal: Cancellation) => Promise<Pick<NotificationSummary, 'unread_count'>>
  failure: (error: unknown) => void
  now?: () => number
  timeoutMs?: number
}) {
  const state = reactive({ count: undefined as number | undefined, busy: false, error: '' })
  const now = options.now ?? Date.now
  let scope: SummaryScope | undefined
  let preferenceRevision = contentPreferenceVersion()
  let generation = 0, mutation = 0, validatedAt: number | undefined, pending = false
  let flight: Promise<void> | undefined
  let cancel: (() => void) | undefined
  let retryAt = 0, paused = false
  function sync() {
    const next = options.scope()
    if (next?.key !== scope?.key || preferenceRevision !== contentPreferenceVersion()) {
      preferenceRevision = contentPreferenceVersion()
      generation++
      cancel?.()
      cancel = undefined
      scope = next
      state.count = undefined
      state.error = ''
      state.busy = false
      validatedAt = undefined
      retryAt = 0
      pending = false
      flight = undefined
    }
    return scope
  }
  function refresh(force = false): Promise<void> {
    const active = sync()
    if (!active || paused) return Promise.resolve()
    if (force) pending = true
    if (flight) return flight
    if (!force && now() < retryAt) return Promise.resolve()
    if (!force && validatedAt !== undefined && now() - validatedAt < 30_000) return Promise.resolve()
    pending = true
    const turn = generation
    let expire!: (error: Error) => void
    const ended = new Promise<never>((_resolve, reject) => { expire = reject })
    const cancelled = new Error('未读数量请求已取消')
    const cancellation = createCancellation()
    const timeout = options.timeoutMs
    const timer = setTimeout(() => {
      expire(new Error('未读数量更新超时，请下拉刷新重试'))
      cancellation.abort()
    },
      timeout !== undefined && Number.isFinite(timeout) && timeout > 0 ? timeout : 5000)
    const abort = () => { expire(cancelled); cancellation.abort(); clearTimeout(timer) }
    cancel = abort
    // Publish the flight before calling read: synchronous invalidation must join it.
    const operation = Promise.resolve().then(async () => {
      if (turn !== generation) return
      // Coalesce one follow-up read; repeated invalidation must not keep a flight alive forever.
      for (let pass = 0; pass < 2 && pending && turn === generation; pass++) {
        pending = false
        const version = mutation
        try {
          const result = await Promise.race([options.read(active.school, cancellation.signal), ended])
          sync()
          if (turn === generation && version === mutation) {
            state.count = result.unread_count
            state.error = ''
            validatedAt = now()
            retryAt = 0
          }
        } catch (error) {
          sync()
          if (turn === generation && error !== cancelled) {
            pending = false
            validatedAt = undefined
            retryAt = now() + 5000
            state.error = error instanceof Error ? error.message : '未读数量暂未更新，请下拉刷新重试'
            try { options.failure(error) } catch { /* Badge failures must not reject page lifecycle hooks. */ }
          }
          break
        }
      }
      if (turn === generation && pending) validatedAt = undefined
    }).finally(() => {
      clearTimeout(timer)
      if (cancel === abort) cancel = undefined
      if (flight === operation) { flight = undefined; state.busy = false }
    })
    // Cancellation can happen before the deferred read starts.
    void ended.catch(() => {})
    flight = operation
    state.busy = true
    return operation
  }
  function invalidate() {
    sync()
    mutation++
    validatedAt = undefined
    pending = true
    return refresh()
  }
  function pause() {
    paused = true
    generation++
    if (flight) validatedAt = undefined
    cancel?.()
    cancel = undefined
    flight = undefined
    pending = false
    state.busy = false
  }
  function resume() { paused = false }
  return { state, sync, refresh, invalidate, pause, resume }
}
