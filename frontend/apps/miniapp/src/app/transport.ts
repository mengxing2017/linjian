import { ApiError, type Transport, type TransportRequest } from '../features/identity/api/contract'
import { credentials } from './credentials'
import { createDownloadQueue } from '../shared/download-queue'
import { parseResponseBody } from '../shared/response-body'
import { recordPerformance } from '../shared/performance'
const active = new Set<{ abort(): void }>()
const downloads = createDownloadQueue()
export function cancelRequests() {
  downloads.clear()
  for (const task of active) task.abort()
  active.clear()
}
credentials.subscribe(cancelRequests)
export function trustedOrigin(value: string) {
  if (!value)
    throw new ApiError(
      0,
      'api_origin_missing',
      '未配置 VITE_LINJIAN_API_BASE_URL，请在 apps/miniapp/.env.local 中填写 API 的 HTTPS 域名后重新编译',
    )
  const origin = value.replace(/\/+$/, '')
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin))
    throw new ApiError(
      0,
      'api_origin_invalid',
      'VITE_LINJIAN_API_BASE_URL 必须是无路径的 HTTPS origin，例如 https://api.example.com',
    )
  return origin
}
export function createUniTransport(base: string): Transport {
  // Validate only when used, so an unconfigured build can show a useful error.
  const send: Transport = (request: TransportRequest) =>
    new Promise((resolve, reject) => {
      const origin = trustedOrigin(base)
      const revision = credentials.revision
      const started = Date.now()
      let status: number | undefined, outcome = 'pending'
      let responseBytes: number | undefined
      if (request.signal?.aborted) {
        reject(new Error('请求已取消'))
        return
      }
      let settled = false
      let task: UniApp.RequestTask | undefined
      const cleanup = () => {
        clearTimeout(deadline)
        active.delete(cancellation)
        request.signal?.removeEventListener('abort', abort)
      }
      const finish = () => {
        if (settled) return false
        settled = true
        cleanup()
        recordPerformance({ stage: 'request', path: request.path.split('?')[0], durationMs: Date.now() - started, status, outcome })
        if (request.binary) recordPerformance({ stage: 'download_network', durationMs: Date.now() - started, bytes: responseBytes, priority: request.priority })
        return true
      }
      const abort = () => {
        if (settled) return
        outcome = 'cancelled'
        finish()
        reject(new Error(revision !== credentials.revision ? '会话已更新' : '请求已取消'))
        task?.abort()
      }
      const cancellation = { abort }
      const timeoutMs = request.timeoutMs ?? 15000
      // Some platform/network failures never call fail/complete. Bound our own
      // promise and release the physical request even when those callbacks vanish.
      const deadline = setTimeout(() => {
        if (settled) return
        outcome = 'timeout'
        finish()
        reject(new ApiError(0, 'network_timeout', '网络请求超时，请重试'))
        task?.abort()
      }, timeoutMs)
      active.add(cancellation)
      request.signal?.addEventListener('abort', abort, { once: true })
      try {
        task = uni.request({
          url: origin + request.path,
          method: request.method as UniApp.RequestOptions['method'],
          header: {
            ...request.headers,
            ...(![
              '/api/v1/site-settings',
              '/api/v1/auth/miniapp/onboarding/avatar-assets',
              '/api/v1/auth/miniapp/account-cancellations/status',
              '/api/v1/auth/miniapp/refresh',
              '/api/v1/auth/miniapp/logout',
              '/api/v1/auth/miniapp/reauthenticate',
            ].includes(request.path) && credentials.token
              ? { Authorization: `Bearer ${credentials.token}` }
              : {}),
          },
          data: request.body,
          responseType: request.binary ? 'arraybuffer' : 'text',
          dataType: 'text',
          timeout: timeoutMs,
          success(response) {
            if (settled) return
            status = response.statusCode; outcome = status >= 400 ? 'http_error' : 'response'
            if (response.data instanceof ArrayBuffer) responseBytes = response.data.byteLength
            if (revision !== credentials.revision) {
              outcome = 'cancelled'; finish()
              reject(new Error('会话已更新'))
              return
            }
            let body: unknown
            const parsing = Date.now()
            try { body = parseResponseBody(response.data, response.statusCode, !!request.binary) }
            catch (cause) { outcome = 'parse_error'; finish(); reject(cause); return }
            finally { recordPerformance({ stage: 'response_parse', durationMs: Date.now() - parsing, path: request.path.split('?')[0], status: response.statusCode, bytes: responseBytes }) }
            finish()
            resolve({
              status: response.statusCode,
              headers: response.header as Record<string, string>,
              body,
            })
          },
          fail(error) {
            if (settled) return
            outcome = 'network_error'
            finish()
            reject(
              new ApiError(
                0,
                'network_error',
                `网络请求失败（${error.errMsg}），请检查网络、API 域名或开发者工具域名校验`,
              ),
            )
          },
          complete() {
            // success/fail settle and clean up independently of this callback.
          },
        })
      } catch (cause) {
        if (!settled) {
          outcome = 'network_error'
          finish()
          reject(cause)
        }
      }
    })
  return (request) => {
    if (!request.binary) return send(request)
    const queuedAt = Date.now()
    return downloads.run(() => {
      const remaining = (request.timeoutMs ?? 15000) - Math.max(0, Date.now() - queuedAt)
      if (remaining <= 0) throw new ApiError(0, 'download_timeout', '图片加载超时，请重试')
      return send({ ...request, timeoutMs: remaining })
    }, request.signal, request.priority)
  }
}
