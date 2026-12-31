import { createCancellation } from '../../shared/cancellation'

type Signal = ReturnType<typeof createCancellation>['signal']
type Result<Value> = { kind: 'ready'; value: Value } | { kind: 'failed'; error: unknown } | { kind: 'cancelled' }
type Entry<Value> = {
  key: string
  taken: boolean
  readyUntil: number
  cancel: () => void
  promise: Promise<Result<Value>>
}

export function createNextPageBuffer<Value>(timeout = 3_000, ttl = 15_000) {
  let entry: Entry<Value> | undefined

  function invalidate() {
    const previous = entry
    entry = undefined
    previous?.cancel()
  }

  function start(key: string, load: (signal: Signal) => Promise<Value>) {
    if (entry?.key === key) return false
    invalidate()
    const operation = createCancellation()
    let settle!: (result: Result<Value>) => void
    let expiry: ReturnType<typeof setTimeout> | undefined
    const timer = setTimeout(() => stop(), timeout)
    function stop() {
      globalThis.clearTimeout(timer)
      globalThis.clearTimeout(expiry)
      operation.abort()
      settle({ kind: 'cancelled' })
    }
    const request: Entry<Value> = { key, taken: false, readyUntil: 0, cancel: stop, promise: new Promise(resolve => { settle = resolve }) }
    entry = request
    void Promise.resolve().then(async () => {
      if (operation.signal.aborted) return
      try {
        const value = await load(operation.signal)
        if (operation.signal.aborted) return
        globalThis.clearTimeout(timer)
        request.readyUntil = Date.now() + ttl
        if (!request.taken) expiry = setTimeout(() => { if (entry === request) invalidate() }, ttl)
        settle({ kind: 'ready', value })
      } catch (error) {
        if (operation.signal.aborted) return
        globalThis.clearTimeout(timer)
        settle({ kind: 'failed', error })
      }
    })
    return true
  }

  function take(key: string) {
    const request = entry
    if (!request || request.taken) return undefined
    if (request.key !== key || (request.readyUntil && request.readyUntil <= Date.now())) { invalidate(); return undefined }
    request.taken = true
    const release = () => { if (entry === request) invalidate() }
    return { ready: !!request.readyUntil, result: request.promise, current: () => entry === request, release }
  }

  return { start, take, invalidate }
}
