import type { TransportRequest } from './client'
import { ApiError } from './protocol'
export async function sendBrowser(
  request: TransportRequest,
  requestBody: BodyInit | undefined = request.body,
  unauthorized?: () => void,
) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  if (request.signal?.aborted) cancel()
  request.signal?.addEventListener('abort', cancel, { once: true })
  let timedOut = false
  const timeout = setTimeout(() => { timedOut = true; cancel() }, request.timeoutMs ?? 15000)
  try {
    const response = await fetch(request.path, {
      method: request.method,
      credentials: 'same-origin',
      headers: request.headers,
      body: requestBody,
      signal: controller.signal,
    })
    let body: unknown
    try {
      body = request.binary && response.ok ? await response.arrayBuffer() : await response.json()
    } catch (error) {
      if (controller.signal.aborted || (response.ok && !(error instanceof SyntaxError))) throw error
      body = undefined
    }
    if (response.status === 401 && !controller.signal.aborted) {
      unauthorized?.()
    }
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers.entries()),
      body,
    }
  } catch (error) {
    if (request.signal?.aborted) throw new ApiError(0, 'cancelled', '请求已取消')
    if (timedOut) throw new ApiError(0, 'timeout', '请求超时，请核对操作结果后重试')
    if (error instanceof ApiError) throw error
    throw new ApiError(0, 'network_error', '网络中断，请刷新记录核对操作结果')
  } finally {
    clearTimeout(timeout)
    request.signal?.removeEventListener('abort', cancel)
  }
}
