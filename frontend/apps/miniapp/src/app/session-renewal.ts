import {
  ApiError,
  type MiniappCredentials,
  type Transport,
  type TransportRequest,
} from '../features/identity/api/contract'
import { credentials } from './credentials'

interface Operations {
  refresh: (token: string, key: string) => Promise<MiniappCredentials>
  reauthenticate: (token: string, key: string) => Promise<MiniappCredentials>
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

const publicAuthPaths = new Set([
  '/api/v1/auth/miniapp/refresh',
  '/api/v1/auth/miniapp/logout',
  '/api/v1/auth/miniapp/reauthenticate',
  '/api/v1/auth/miniapp/onboarding',
  '/api/v1/auth/miniapp/onboarding/status',
  '/api/v1/auth/miniapp/onboarding/confirm',
  '/api/v1/auth/miniapp/onboarding/complete',
  '/api/v1/auth/miniapp/onboarding/cancel',
  '/api/v1/auth/miniapp/onboarding/avatar-assets',
  '/api/v1/auth/miniapp/account-cancellations/status',
])
function protectedRequest(path: string) { return !publicAuthPaths.has(path) }

export function createSessionCoordinator(operations: Operations) {
  let pending: { epoch: number; promise: Promise<void> } | undefined
  function ensure(force = false) {
    const epoch = credentials.revision
    if (!credentials.token || (!force && !credentials.needsRefresh())) return Promise.resolve()
    if (pending?.epoch === epoch) return pending.promise
    const promise = (async () => {
      try {
        let newFamily = credentials.reauthenticating
        let value: MiniappCredentials
        if (newFamily)
          value = await operations.reauthenticate(
            credentials.refreshToken,
            credentials.requestKey(),
          )
        else {
          try {
            value = await operations.refresh(credentials.refreshToken, credentials.requestKey())
          } catch (error) {
            if (
              error instanceof ApiError &&
              error.code === 'refresh_expired' &&
              epoch === credentials.revision
            ) {
              credentials.beginReauthentication()
              newFamily = true
              value = await operations.reauthenticate(
                credentials.refreshToken,
                credentials.requestKey(),
              )
            } else throw error
          }
        }
        credentials.rotate(value, epoch, newFamily)
      } catch (error) {
        if (epoch !== credentials.revision) throw new ApiError(0, 'cancelled', '登录操作已取消')
        if (error instanceof ApiError && terminal.has(error.code)) credentials.clear()
        throw error
      }
    })().finally(() => {
      if (pending?.promise === promise) pending = undefined
    })
    pending = { epoch, promise }
    return promise
  }
  function transport(send: Transport): Transport {
    return async (request: TransportRequest) => {
      const epoch = credentials.revision
      if (protectedRequest(request.path)) await ensure()
      if (epoch !== credentials.revision || request.signal?.aborted)
        throw new ApiError(0, 'cancelled', '请求已取消')
      const generation = credentials.generation
      const response = await send(request)
      if (epoch !== credentials.revision) throw new ApiError(0, 'cancelled', '登录状态已改变')
      if (!protectedRequest(request.path)) return response
      const code = codeOf(response.body)
      if (['session_revoked', 'refresh_reused', 'miniapp_user_banned'].includes(code)) {
        credentials.clear()
        return response
      }
      if (response.status !== 401) return response
      if (!credentials.bundle) return response
      if (generation === credentials.generation) await ensure(true)
      if (epoch !== credentials.revision || request.signal?.aborted)
        throw new ApiError(0, 'cancelled', '请求已取消')
      const safe = ['GET', 'HEAD'].includes(request.method) || code === 'session_expired'
      if (!safe) return response
      const retry = await send(request)
      if (epoch !== credentials.revision) throw new ApiError(0, 'cancelled', '登录状态已改变')
      if (retry.status === 401 || ['session_revoked', 'refresh_reused', 'miniapp_user_banned'].includes(codeOf(retry.body)))
        credentials.clear()
      return retry
    }
  }
  return { ensure, transport }
}
