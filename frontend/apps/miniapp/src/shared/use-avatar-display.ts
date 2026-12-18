import { computed, onUnmounted, shallowRef, watch } from 'vue'

interface AvatarRequest {
  source?: string | null
  identity?: string | null
  version?: string | null
}
interface Environment {
  request: () => AvatarRequest
  load: (request: AvatarRequest & { source: string }, owner: object) => Promise<string>
  release: (owner: object) => void
  invalidate: (request: AvatarRequest & { source: string }, path: string, owner: object) => void
  retain: (request: AvatarRequest & { source: string }, path: string, owner: object) => boolean
  scope: () => string
  onScopeChange: (listener: () => void) => () => void
}
type Target = AvatarRequest & { source: string }
type Layer = { id: number; path: string; request: Target; owner: object; retry: boolean }
const recent = new WeakMap<Environment['release'], { scope: string; items: Map<string, { path: string; request: Target }> }>()

function unavailable(error: unknown) {
  if (!error || typeof error !== 'object' || !('status' in error)) return false
  return [400, 401, 403, 404, 410].includes(Number(error.status))
}

export function useAvatarDisplay(env: Environment) {
  const current = shallowRef<Layer>(), pending = shallowRef<Layer>()
  let revision = 0, loading: object | undefined
  const layers = computed(() => [current.value, pending.value].flatMap(layer => layer ? [{ id: layer.id, path: layer.path, visible: layer === current.value }] : []))

  function remembered() {
    const scope = env.scope()
    const previous = recent.get(env.release)
    if (previous?.scope === scope) return previous.items
    const items = new Map<string, { path: string; request: Target }>()
    recent.set(env.release, { scope, items })
    return items
  }

  function dropCurrent() {
    if (current.value) env.release(current.value.owner)
    current.value = undefined
  }
  function cancelPending() {
    revision++
    if (loading) env.release(loading)
    loading = undefined; pending.value = undefined
  }
  function clear() { cancelPending(); dropCurrent() }

  async function load(request: AvatarRequest, retry = false) {
    cancelPending()
    if (!request.source) { if (request.identity) remembered().delete(request.identity); dropCurrent(); return }
    const visible = current.value?.request
    if (visible && (visible.identity !== request.identity || (!request.identity && visible.source !== request.source))) dropCurrent()
    if (!retry && current.value && visible && (visible.identity && visible.version && visible.version === request.version
      ? true : visible.source === request.source && visible.version === request.version)) return
    const target = { ...request, source: request.source }, id = revision, owner = {}
    if (!current.value && !retry && target.identity) {
      const old = remembered().get(target.identity), oldOwner = {}
      if (old && env.retain(old.request, old.path, oldOwner)) {
        current.value = { ...old, id: -id, owner: oldOwner, retry: false }
        if (old.request.source === target.source && old.request.version === target.version) return
      }
    }
    loading = owner
    try {
      const path = await env.load(target, owner)
      if (id === revision) pending.value = { id, path, request: target, owner, retry }
    } catch (cause) {
      if (id !== revision) return
      cancelPending()
      if (unavailable(cause)) { if (target.identity) remembered().delete(target.identity); dropCurrent() }
    }
  }

  function loaded(id: number) {
    const next = pending.value
    if (!next || next.id !== id) return
    dropCurrent()
    current.value = next; pending.value = undefined; loading = undefined
    if (next.request.identity) {
      const items = remembered()
      items.delete(next.request.identity)
      items.set(next.request.identity, { path: next.path, request: next.request })
      if (items.size > 64) items.delete(items.keys().next().value!)
    }
  }
  function failed(id: number) {
    const candidate = pending.value?.id === id ? pending.value : undefined
    const visible = current.value?.id === id ? current.value : undefined
    const layer = candidate ?? visible
    if (!layer) return
    if (layer.request.identity && remembered().get(layer.request.identity)?.path === layer.path) remembered().delete(layer.request.identity)
    env.invalidate(layer.request, layer.path, layer.owner)
    if (candidate) cancelPending()
    else dropCurrent()
    if (!layer.retry && (candidate || !loading)) void load(env.request(), true)
  }

  const stop = env.onScopeChange(clear)
  watch(env.request, (request, before) => {
    if (!before || request.source !== before.source || request.identity !== before.identity || request.version !== before.version) void load(request)
  }, { immediate: true })
  onUnmounted(() => { stop(); clear() })
  return { layers, loaded, failed }
}
