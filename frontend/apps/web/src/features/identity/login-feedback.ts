import { ApiError, adminLoginErrors } from './api'

export function loginErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return '登录失败，请稍后重试'
  for (const [code, failure] of Object.entries(adminLoginErrors)) {
    if (error.code === code && error.status === failure.status) return failure.message
  }
  if (error.status === 429) return '登录尝试过于频繁，请稍后再试'
  if (error.status === 0 && error.code === 'network_error') return '网络连接异常，请稍后重试'
  if (error.status >= 500) return '登录服务暂时不可用，请稍后重试'
  if (error.status === 403) return '登录请求被拒绝，请刷新页面后重试；如仍失败请联系管理员'
  if (error.status === 401) return '身份验证未通过，请刷新页面后重试；如仍失败请联系管理员'
  return '登录失败，请稍后重试'
}
