// Structural signal supported by uni.request; does not require AbortController.
export function createCancellation() {
  let aborted = false
  const listeners = new Set<() => void>()
  const signal = {
    get aborted() { return aborted },
    addEventListener(_type: 'abort', callback: () => void) { listeners.add(callback) },
    removeEventListener(_type: 'abort', callback: () => void) { listeners.delete(callback) },
  }
  return { signal, abort() {
    if (aborted) return
    aborted = true
    for (const listener of listeners) listener()
    listeners.clear()
  } }
}
