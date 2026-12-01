import { Alert, Button, Form, Input } from 'antd'
import { useCallback } from 'react'
import { useAdminCaptcha } from './use-admin-captcha'
import type { AdminLoginInput } from './api'
import { Field } from '../../shared/field'
import {
  SiteBrand,
  SiteFooter,
  text,
  useSiteSettings,
  useSiteTitle,
} from '../site'

export function SignIn({
  error,
  busy,
  onLogin,
}: {
  error: string
  busy: boolean
  onLogin: (values: AdminLoginInput) => Promise<void>
}) {
  const [form] = Form.useForm()
  const clearAnswer = useCallback(() => form.setFieldValue('captcha_code', ''), [form])
  const challenge = useAdminCaptcha(clearAnswer)
  async function submit(values: { username: string; password: string; captcha_code: string }) {
    const captcha = challenge.captcha
    if (busy || !captcha || Date.parse(captcha.expires_at) <= Date.now()) return
    try {
      await onLogin({ ...values, captcha_id: captcha.id })
    } catch (error) {
      await challenge.failed(error)
    }
  }
  const { settings } = useSiteSettings()
  const intro = text(settings.login_intro)
  useSiteTitle()
  return (
    <div className="auth-page">
      <section className="auth-panel">
        <SiteBrand className="auth-brand" />
        <div>
          <h1>登录工作空间</h1>
          {intro && <p>{intro}</p>}
        </div>
        {error && <Alert type="error" title={error} showIcon />}
        <Form form={form} layout="vertical" onFinish={submit} disabled={busy} className="business-form">
          <Field name="username" required label={<>账号</>}>
            <Input
              name="username"
              placeholder="请输入账号"
              autoComplete="username"
              maxLength={100}
            />
          </Field>
          <Field name="password" required label={<>密码</>}>
            <Input.Password
              name="password"
              placeholder="请输入密码"
              autoComplete="current-password"
              maxLength={128}
            />
          </Field>
          <Form.Item name="captcha_code" label="验证码" htmlFor="linjian-admin-captcha-code" normalize={(value: string) => value.toUpperCase()} rules={[
            { required: true, message: '请填写验证码' },
            { pattern: /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/, message: '请输入图片中的四位字符' },
          ]}>
            <Input id="linjian-admin-captcha-code" name="captcha_code" placeholder="请输入图片中的四位字符" maxLength={4} autoComplete="off" autoCorrect="off" spellCheck={false} />
          </Form.Item>
          <div className="admin-login-captcha">
            {challenge.captcha && <button type="button" className="admin-login-captcha-image" aria-label="刷新登录验证码" disabled={busy} onClick={() => { void challenge.refresh() }}>
              <img src={challenge.captcha.image_data_url} width={130} height={40} alt="登录验证码" />
            </button>}
            <Button disabled={busy || challenge.cooldown > 0} onClick={() => { void challenge.refresh() }}>
              {challenge.cooldown > 0 ? `${challenge.cooldown} 秒后重试` : challenge.captcha ? '换一张' : '重新获取验证码'}
            </Button>
            {challenge.loading && <span role="status">正在加载验证码…</span>}
          </div>
          {challenge.message && <p role="status">{challenge.message}</p>}
          <Button type="primary" htmlType="submit" block loading={busy} disabled={busy || !challenge.captcha || challenge.loading || challenge.cooldown > 0}>
            {busy ? '正在登录…' : '登录'}
          </Button>
        </Form>
        <p className="auth-caption">使用管理员分配的账号进入工作空间</p>
        <a href="/docs/guide/quick-start">登录与使用帮助</a>
      </section>
      <SiteFooter />
    </div>
  )
}
