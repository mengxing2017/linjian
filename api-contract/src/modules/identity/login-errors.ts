export const adminLoginErrors = {
  captcha_required: { status: 422, message: '请填写验证码' },
  captcha_invalid: { status: 422, message: '验证码错误或已失效，请重新输入' },
  captcha_expired: { status: 422, message: '验证码已过期，请重新输入' },
  user_not_found: { status: 401, message: '用户不存在' },
  invalid_credentials: { status: 401, message: '用户名或密码错误' },
  account_unavailable: { status: 403, message: '该账号无法登录，请联系管理员' },
} as const
