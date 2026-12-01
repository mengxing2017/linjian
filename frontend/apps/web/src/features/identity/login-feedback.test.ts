import { expect, it } from 'vitest'
import { ApiError } from './api'
import { loginErrorMessage } from './login-feedback'

it.each<[number, string, string]>([
  [401, 'user_not_found', '用户不存在'],
  [401, 'invalid_credentials', '用户名或密码错误'],
  [403, 'account_unavailable', '该账号无法登录，请联系管理员'],
  [401, 'unauthorized', '身份验证未通过，请刷新页面后重试；如仍失败请联系管理员'],
  [403, 'forbidden', '登录请求被拒绝，请刷新页面后重试；如仍失败请联系管理员'],
  [429, 'rate_limited', '登录尝试过于频繁，请稍后再试'],
  [0, 'network_error', '网络连接异常，请稍后重试'],
  [500, 'internal', '登录服务暂时不可用，请稍后重试'],
  [503, 'unavailable', '登录服务暂时不可用，请稍后重试'],
  [502, 'invalid_credentials', '登录服务暂时不可用，请稍后重试'],
  [200, 'invalid_document', '登录失败，请稍后重试'],
  [422, 'validation', '登录失败，请稍后重试'],
])('classifies %s/%s without reflecting internal details', (status, code, message) => {
  expect(loginErrorMessage(new ApiError(status, code, 'internal-sensitive-detail'))).toBe(message)
})

it.each([undefined, null, '', {}, new Error(''), new Error('internal-sensitive-detail')])(
  'always provides a safe fallback for unknown errors: %s', error => {
    expect(loginErrorMessage(error)).toBe('登录失败，请稍后重试')
  },
)
