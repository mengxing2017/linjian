import { ApiError, type Cancellation } from '../features/identity/api/contract'
import { createCancellation } from '../shared/cancellation'
import { awaitCancellation } from '../shared/await-cancellation'

export async function wechatLoginCode(signal?: Cancellation) {
  const cancellation = createCancellation()
  const abort = () => cancellation.abort()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; abort() }, 10000)
  signal?.addEventListener('abort', abort, { once: true })
  try {
    if (signal?.aborted) throw new ApiError(0, 'cancelled', '请求已取消')
    const result = await awaitCancellation(uni.login({ provider: 'weixin' }), cancellation.signal)
    if (!result.code) throw new Error('微信登录未返回有效凭证，请重试')
    return result.code
  } catch (cause) {
    if (timedOut) throw new ApiError(0, 'wechat_login_timeout', '微信登录超时，请重试')
    throw cause
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
