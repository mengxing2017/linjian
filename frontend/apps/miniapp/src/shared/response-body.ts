import { ApiError } from '../features/identity/api/contract'

export const MAX_ERROR_BODY_BYTES = 64 * 1024

/** Error responses are small JSON documents, never unbounded image buffers. */
export function parseResponseBody(data: unknown, status: number, binary: boolean): unknown {
  if (binary && status < 400) return data
  let text = data
  if (status >= 400 && data instanceof ArrayBuffer) {
    if (data.byteLength > MAX_ERROR_BODY_BYTES) throw new ApiError(status, 'error_body_too_large', '接口错误响应过大，请稍后重试')
    try {
      const bytes = new Uint8Array(data)
      const chunks: string[] = []
      for (let start = 0; start < bytes.length; start += 1024) {
        let chunk = ''
        for (let index = start; index < Math.min(start + 1024, bytes.length); index++) chunk += '%' + bytes[index].toString(16).padStart(2, '0')
        chunks.push(chunk)
      }
      text = decodeURIComponent(chunks.join(''))
    } catch { return undefined }
  }
  if (status >= 400 && typeof text === 'string' && text.length > MAX_ERROR_BODY_BYTES) throw new ApiError(status, 'error_body_too_large', '接口错误响应过大，请稍后重试')
  if (typeof text !== 'string') return text
  try { return JSON.parse(text) } catch { return undefined }
}
