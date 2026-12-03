import { ApiError, type Cancellation } from '../features/identity/api/contract'

/** A caller can stop waiting without cancelling work shared by other callers. */
export function awaitCancellation<T>(work: Promise<T>, signal?: Cancellation): Promise<T> {
  if (!signal) return work
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (complete: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      complete()
    }
    const abort = () => finish(() => reject(new ApiError(0, 'cancelled', '请求已取消')))
    signal.addEventListener('abort', abort, { once: true })
    // Always observe the underlying result, including a late rejection.
    work.then(value => finish(() => resolve(value)), cause => finish(() => reject(cause)))
    if (signal.aborted) abort()
  })
}
