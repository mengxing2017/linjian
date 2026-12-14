import { shallowRef } from 'vue'
import { ApiError } from '../identity/api'
import { schoolContext, scopeKey } from '../school-context/context'
import { serviceApi, type EffectiveService, type EffectiveChannel } from './api'
import { uuid } from './policy'
import { executeServiceChannel } from './service-actions'
import { sendServiceEvent, sendServiceOutcome } from './service-metrics'

type Placement = 'home_shortcut' | 'more_services'
type Phase = 'loading' | 'ready' | 'failed' | 'unavailable'
type Target = { channel: EffectiveChannel; version: string; offset: number; expires: number }
type Entry = { target?: Target; pending?: Promise<Target> }
type Panel = { item: EffectiveService; phase: Phase }
const fresh = (target?: Target): target is Target => !!target && Date.now() < target.expires

export function createServiceNavigation(placement: Placement, getCycle: () => string, refresh: () => void) {
  const panel = shallowRef<Panel>()
  const cache = new Map<string, Entry>()
  const queue = new Map<string, EffectiveService>()
  let generation = 0
  let prefetching = 0
  let release: (() => void) | undefined

  function key(item: EffectiveService) {
    return item.action.kind === 'external'
      ? `${scopeKey()}:${item.id}:${item.action.version_id}:${item.revision}:${item.override_revision}`
      : undefined
  }

  function detail(item: EffectiveService, cacheKey: string) {
    const entry = cache.get(cacheKey) ?? {}
    if (entry.pending) return entry.pending
    const school = schoolContext.id
    const expected = item.action
    const pending = serviceApi.detail(school, item.id).then(value => {
      const action = value.action
      if (key(item) !== cacheKey || expected.kind !== 'external' || value.id !== item.id ||
        action.kind !== 'external' || action.version_id !== expected.version_id || action.channel !== expected.channel ||
        value.revision !== item.revision || value.override_revision !== item.override_revision ||
        value.destination?.key !== action.channel || value.destination.action.kind !== 'mini_program') {
        throw new ApiError(404, 'NOT_FOUND', '服务暂不可用')
      }
      const received = Date.now()
      const serverTime = Date.parse(value.server_time ?? '')
      const offset = Number.isFinite(serverTime) ? serverTime - received : 0
      const expires = Math.min(received + 60_000, value.ends_at ? Date.parse(value.ends_at) - offset : Infinity)
      const target: Target = { channel: value.destination, version: action.version_id, offset, expires }
      if (!fresh(target)) throw new ApiError(404, 'NOT_FOUND', '服务暂不可用')
      if (cache.get(cacheKey) === entry) entry.target = target
      return target
    }).finally(() => {
      if (cache.get(cacheKey) === entry) entry.pending = undefined
    })
    entry.pending = pending
    cache.set(cacheKey, entry)
    return pending
  }

  function drain() {
    for (const [cacheKey, item] of queue) {
      if (prefetching >= 3) break
      queue.delete(cacheKey)
      if (key(item) !== cacheKey || cache.get(cacheKey)?.pending || fresh(cache.get(cacheKey)?.target)) continue
      prefetching++
      void detail(item, cacheKey).catch(() => {}).finally(() => { prefetching--; drain() })
    }
  }

  function prefetch(item: EffectiveService) {
    const cacheKey = key(item)
    if (!cacheKey) return
    queue.set(cacheKey, item)
    drain()
  }

  function prepare(item: EffectiveService, cacheKey: string) {
    const pending: Panel = { item, phase: 'loading' }
    panel.value = pending
    queue.delete(cacheKey)
    const current = () => panel.value === pending && key(item) === cacheKey
    void detail(item, cacheKey).then(() => {
      if (current()) panel.value = { item, phase: 'ready' }
    }, error => {
      if (!current()) return
      const unavailable = error instanceof ApiError && [401, 403, 404, 409, 410].includes(error.status)
      panel.value = { item, phase: unavailable ? 'unavailable' : 'failed' }
    })
  }

  function launch(item: EffectiveService, target: Target) {
    const turn = generation, scope = scopeKey(), school = schoolContext.id, cycle = getCycle(), attempt = uuid()
    const occurredAt = () => new Date(Date.now() + target.offset).toISOString()
    panel.value = undefined
    let settled = false
    const unlock = () => {
      clearTimeout(deadline)
      if (release === unlock) release = undefined
    }
    const deadline = setTimeout(unlock, 30_000)
    release = unlock
    const clickEvent = { event_id: attempt, resource_id: item.id, event_type: 'click' as const, display_cycle: cycle,
      occurred_at: occurredAt(), channel: target.channel.key, target_version_id: target.version, placement, attempt_id: attempt }
    let acceptClick: (accepted: boolean) => void = () => {}
    const click = new Promise<boolean>(resolve => { acceptClick = resolve })
    executeServiceChannel(target.channel, undefined, outcome => {
      if (settled) return
      settled = true
      const current = release === unlock && turn === generation && scope === scopeKey()
      unlock()
      if (scope !== scopeKey()) return
      sendServiceOutcome(school, scope, click, { event_id: uuid(), click_id: attempt, attempt_id: attempt,
        stage: 'navigation_api', outcome, occurred_at: occurredAt() })
      if (current && outcome === 'fail') {
        const cacheKey = key(item)
        if (cacheKey) cache.delete(cacheKey)
        panel.value = { item, phase: 'failed' }
      }
    })
    void sendServiceEvent(school, clickEvent).then(acceptClick, () => acceptClick(false))
  }

  function open(item: EffectiveService) {
    if (release || panel.value?.phase === 'loading') return
    const cacheKey = key(item)
    if (!cacheKey) return
    const target = cache.get(cacheKey)?.target
    if (fresh(target)) launch(item, target)
    else prepare(item, cacheKey)
  }

  function close() {
    const unavailable = panel.value?.phase === 'unavailable'
    panel.value = undefined
    if (unavailable) refresh()
  }

  function reset() {
    generation++
    panel.value = undefined
    release?.()
    queue.clear()
    cache.clear()
  }

  return { panel, prefetch, open, close, reset }
}
