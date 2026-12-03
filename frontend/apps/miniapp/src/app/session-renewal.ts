import {
  ApiError,
  type MiniappCredentials,
  type Transport,
  type TransportRequest,
  type Cancellation,
} from '../features/identity/api/contract'
import { credentials } from './credentials'
import { createCancellation } from '../shared/cancellation'
import { awaitCancellation } from '../shared/await-cancellation'
import { requiresSession } from './request-policy'

interface Operations {
  refresh: (token: string, key: string, signal: Cancellation) => Promise<MiniappCredentials>
  reauthenticate: (token: string, key: string, signal: Cancellation) => Promise<MiniappCredentials>
}

const terminal = new Set([
  'session_revoked',
  'refresh_reused',
  'refresh_expired',
  'miniapp_user_banned',
  'miniapp_identity_changed',
  'unauthorized',
])

function codeOf(body: unknown) {
  if (!body || typeof body !== 'object' || !('errors' in body) || !Array.isArray(body.errors))
    return ''
  const error: unknown = body.errors[0]
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
    ? error.code
    : ''
}

export function createSessionCoordinator(operations: Operations, options: { renewalTimeoutMs?: number } = {}) {
  let pending: { epoch: number; promise: Promise<void> } | undefined
  function ensure(force = false) {
    const epoch = credentials.revision
    if (!credentials.token || (!force && !credentials.needsRefresh())) return Promise.resolve()
    if (pending?.epoch === epoch) return pending.promise
    const cancellation = createCancellation()
    const stop = credentials.subscribe(() => cancellation.abort())
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; cancellation.abort() }, options.renewalTimeoutMs ?? 15000)
    const promise = (async () => {
      try {
        let newFamily = credentials.reauthenticating
        let value: MiniappCredentials
        if (newFamily)
          value = await awaitCancellation(operations.reauthenticate(
            credentials.refreshToken,
            credentials.requestKey(),
            cancellation.signal,
          ), cancellation.signal)
        else {
          try {
            value = await awaitCancellation(operations.refresh(credentials.refreshToken, credentials.requestKey(), cancellation.signal), cancellation.signal)
          } catch (error) {
            if (
              error instanceof ApiError &&
              error.code === 'refresh_expired' &&
              epoch === credentials.revision
            ) {
              credentials.beginReauthentication()
              newFamily = true
              value = await awaitCancellation(operations.reauthenticate(
                credentials.refreshToken,
                credentials.requestKey(),
                cancellation.signal,
              ), cancellation.signal)
            } else throw error
          }
        }
        if (cancellation.signal.aborted) throw new ApiError(0, 'cancelled', '登录操作已取消')
        credentials.rotate(value, epoch, newFamily)
      } catch (error) {
        if (timedOut) throw new ApiError(0, 'session_renewal_timeout', '登录状态恢复超时，请重试')
        if (epoch !== credentials.revision) throw new ApiError(0, 'cancelled', '登录操作已取消')
        if (error instanceof ApiError && terminal.has(error.code)) credentials.clear()
        throw error
      }
    })().finally(() => {
      clearTimeout(timer)
      stop()
      if (pending?.promise === promise) pending = undefined
    })
    pending = { epoch, promise }
    return promise
  }
  function transport(send: Transport): Transport {
    return async (request: TransportRequest) => {
      const epoch = credentials.revision
      const cancellation = createCancellation()
      const abort = () => cancellation.abort()
      const timeoutMs = request.timeoutMs ?? 15000
      const deadline = Date.now() + timeoutMs
      let timedOut = false
      const timer = setTimeout(() => { timedOut = true; cancellation.abort() }, timeoutMs)
      request.signal?.addEventListener('abort', abort, { once: true })
      if (request.signal?.aborted) cancellation.abort()
      const signal = cancellation.signal
      const sendWithinBudget = () => {
        const remaining = deadline - Date.now()
        if (remaining <= 0) { timedOut = true; cancellation.abort() }
        if (signal.aborted) throw new ApiError(0, 'cancelled', '请求已取消')
        return awaitCancellation(send({ ...request, signal, timeoutMs: remaining }), signal)
      }
      try {
        if (signal.aborted) throw new ApiError(0, 'cancelled', '请求已取消')
        // A request's deadline includes shared renewal, queueing and its one
        // permitted replay. Cancelling this waiter must not cancel shared renewal.
        if (requiresSession(request.path)) await awaitCancellation(ensure(), signal)
        if (epoch !== credentials.revision || signal.aborted)
          throw new ApiError(0, 'cancelled', '请求已取消')
        const generation = credentials.generation
        const response = await sendWithinBudget()
        if (epoch !== credentials.revision) throw new ApiError(0, 'cancelled', '登录状态已改变')
        if (!requiresSession(request.path)) return response
        const code = codeOf(response.body)
        if (['session_revoked', 'refresh_reused', 'miniapp_user_banned'].includes(code)) {
          credentials.clear()
          return response
        }
        if (response.status !== 401) return response
        if (!credentials.bundle) return response
        if (generation === credentials.generation) await awaitCancellation(ensure(true), signal)
        if (epoch !== credentials.revision || signal.aborted)
          throw new ApiError(0, 'cancelled', '请求已取消')
        const safe = ['GET', 'HEAD'].includes(request.method) || code === 'session_expired'
        if (!safe) return response
        const retry = await sendWithinBudget()
        if (epoch !== credentials.revision) throw new ApiError(0, 'cancelled', '登录状态已改变')
        if (retry.status === 401 || ['session_revoked', 'refresh_reused', 'miniapp_user_banned'].includes(codeOf(retry.body)))
          credentials.clear()
        return retry
      } catch (cause) {
        if (timedOut) throw new ApiError(0, 'network_timeout', '请求超时，请刷新记录核对操作结果')
        throw cause
      } finally {
        clearTimeout(timer)
        request.signal?.removeEventListener('abort', abort)
      }
    }
  }
  return { ensure, transport }
}
