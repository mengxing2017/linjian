import { filterVisiblePosts } from './post-invalidations'
import { computed, ref, shallowRef } from 'vue'
import { displayDenied } from '../../shared/display-snapshots'
import type { Cancellation, HotPostSummary, HotPostsMeta, HotPostsResult, HotRankingPeriod, HotRankingRequest } from './api'

interface Scope {
  key: string
  school: string
}
interface Environment {
  scope: () => Scope | undefined
  read: (school: string, period: HotRankingRequest, signal: Cancellation) => Promise<HotPostsResult>
  failure: (cause: unknown) => void
  navigate: (school: string, post: string) => void
  reducedMotion?: boolean
}

function cancellation() {
  let aborted = false
  const listeners = new Set<() => void>()
  const signal: Cancellation = {
    get aborted() { return aborted },
    addEventListener: (_type, callback) => { listeners.add(callback) },
    removeEventListener: (_type, callback) => { listeners.delete(callback) },
  }
  return {
    signal,
    abort() {
      aborted = true
      listeners.forEach(listener => listener())
      listeners.clear()
    },
  }
}

export function isHotPostsHome(home: boolean, searchPage: boolean, mode: string, search: string, tag: string) {
  return home && !searchPage && mode === 'feed' && !search.trim() && !tag
}

export function createHotPosts(env: Environment) {
  const items = shallowRef<HotPostSummary[]>([])
  const meta = shallowRef<HotPostsMeta>()
  const loading = ref(false)
  const failed = ref(false)
  const selected = ref<HotRankingRequest>('default')
  const enabledPeriods = computed(() => meta.value?.enabled_periods ?? [])
  const period = computed(() => meta.value?.period ?? (selected.value === 'default' ? undefined : selected.value))
  const closed = computed(() => meta.value?.enabled_periods?.length === 0)
  const visible = ref(false)
  const touching = ref(false)
  const page = ref(0)
  const rowsPerPage = ref<1 | 3>(1)
  const pages = computed(() => Array.from({ length: Math.ceil(items.value.length / rowsPerPage.value) }, (_, index) => items.value.slice(index * rowsPerPage.value, (index + 1) * rowsPerPage.value)))
  const autoplay = computed(() => visible.value && pages.value.length > 1 && !loading.value && !failed.value && !touching.value && !env.reducedMotion)
  let generation = 0
  let activeScope: Scope | undefined
  let disposed = false
  let suspended = false
  let inFlight: Promise<void> | undefined
  let controller: ReturnType<typeof cancellation> | undefined
  let queued = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let invalidationTimer: ReturnType<typeof setTimeout> | undefined

  function clearTimers() {
    clearTimeout(retryTimer)
    clearTimeout(invalidationTimer)
    retryTimer = undefined
    invalidationTimer = undefined
  }
  function currentScope() {
    const scope = env.scope()
    return !disposed && visible.value && scope && scope.key === activeScope?.key && scope.school === activeScope.school ? scope : undefined
  }
  function pause() {
    visible.value = false
    generation++
    controller?.abort()
    controller = undefined
    inFlight = undefined
    queued = false
    clearTimers()
    loading.value = false
    failed.value = false
    touching.value = false
  }
  function hide() {
    pause()
    selected.value = 'default'
    items.value = []
    meta.value = undefined
    page.value = 0
    rowsPerPage.value = 1
    activeScope = undefined
  }
  function refresh(): Promise<void> {
    const scope = currentScope()
    if (!scope) return Promise.resolve()
    if (inFlight) {
      queued = true
      return inFlight.then(() => inFlight)
    }
    clearTimers()
    const turn = ++generation
    const requestController = cancellation()
    controller = requestController
    const current = () => turn === generation && !!currentScope()
    loading.value = true
    failed.value = false
    const task = Promise.resolve().then(async () => {
      if (!current()) return
      try {
        const result = await env.read(scope.school, selected.value, requestController.signal)
        if (!current()) return
        if (selected.value !== 'default' && result.meta.enabled_periods && !result.meta.enabled_periods.includes(selected.value)) {
          selected.value = 'default'
          queued = true
        }
        const anchor = pages.value[page.value]?.[0]?.id
        items.value = filterVisiblePosts(scope.key, scope.school, result.items)
        meta.value = result.meta
        const next = anchor ? result.items.findIndex(item => item.id === anchor) : -1
        page.value = next >= 0 ? Math.floor(next / rowsPerPage.value) : 0
      } catch (cause) {
        if (!current()) return
        failed.value = true
        if (displayDenied(cause)) {
          suspended = true
          hide()
        }
        env.failure(cause)
      } finally {
        if (turn === generation) {
          inFlight = undefined
          controller = undefined
          loading.value = false
          if (current()) {
            if (queued) {
              queued = false
              void refresh()
            } else retryTimer = setTimeout(() => { void refresh() }, 60_000)
          }
        }
      }
    })
    inFlight = task
    return task
  }
  function select(period: HotRankingPeriod): Promise<void> {
    if (!currentScope() || !enabledPeriods.value.includes(period) || period === selected.value) return Promise.resolve()
    generation++
    controller?.abort()
    inFlight = undefined
    queued = false
    items.value = []
    page.value = 0
    rowsPerPage.value = 1
    touching.value = false
    selected.value = period
    return refresh()
  }
  function show(revalidate = false): Promise<void> {
    if (revalidate) suspended = false
    if (disposed || suspended) return Promise.resolve()
    const scope = env.scope()
    if (visible.value && scope?.key === activeScope?.key) return inFlight ?? Promise.resolve()
    if (!scope || scope.key !== activeScope?.key || scope.school !== activeScope.school) hide()
    if (!scope) return Promise.resolve()
    activeScope = scope
    items.value = filterVisiblePosts(scope.key, scope.school, items.value)
    visible.value = true
    return refresh()
  }
  function invalidate(event: { scope: string; school: string }) {
    const scope = env.scope()
    if (!scope || scope.key !== activeScope?.key || scope.school !== activeScope.school || event.scope !== scope.key || event.school !== scope.school) return
    items.value = filterVisiblePosts(scope.key, scope.school, items.value)
    if (!visible.value) return
    clearTimeout(invalidationTimer)
    invalidationTimer = setTimeout(() => { void refresh() }, 200)
  }
  function open(item: HotPostSummary) {
    const scope = currentScope()
    if (!scope || item.school_id !== scope.school || !items.value.some(candidate => candidate.id === item.id)) return
    env.navigate(scope.school, item.id)
  }
  function changePage(index: number) {
    if (Number.isInteger(index) && index >= 0 && index < pages.value.length) page.value = index
  }
  function setRowsPerPage(rows: 1 | 3) {
    const anchor = page.value * rowsPerPage.value
    rowsPerPage.value = rows
    page.value = Math.min(Math.floor(anchor / rows), Math.max(0, pages.value.length - 1))
    touching.value = false
  }
  function dispose() {
    hide()
    disposed = true
  }
  return { items, meta, loading, failed, selected, enabledPeriods, period, closed, visible, touching, page, pages, rowsPerPage, setRowsPerPage, autoplay, show, pause, hide, refresh, select, invalidate, open, changePage, dispose }
}
