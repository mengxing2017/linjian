export const adminLoginErrors = {
  user_not_found: { status: 401, message: '用户不存在' },
  invalid_credentials: { status: 401, message: '用户名或密码错误' },
  account_unavailable: { status: 403, message: '该账号无法登录，请联系管理员' },
} as const
