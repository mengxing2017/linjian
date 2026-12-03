import type { Cancellation } from '../features/identity/api/contract'

/** Bound non-interactive platform callbacks; file APIs cannot be physically aborted. */
export function platformOperation<T>(
  start: (resolve: (value: T) => void, reject: (cause: unknown) => void) => void,
  message: string,
  options: { signal?: Cancellation; timeoutMs?: number; late?: (value: T) => void } = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false, abandoned = false
    const finish = (complete: () => void, discard = false) => {
      if (settled) return
      settled = true
      abandoned = discard
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', abort)
      complete()
    }
    const abort = () => finish(() => reject(new Error('操作已取消')), true)
    const timer = setTimeout(() => finish(() => reject(new Error(message)), true), options.timeoutMs ?? 10000)
    options.signal?.addEventListener('abort', abort, { once: true })
    if (options.signal?.aborted) { abort(); return }
    try {
      start(value => {
        if (settled) {
          if (abandoned) { try { options.late?.(value) } catch { /* Best-effort cleanup of a discarded platform output. */ } }
          return
        }
        finish(() => resolve(value))
      }, cause => finish(() => reject(cause), true))
    } catch (cause) { finish(() => reject(cause), true) }
  })
}
