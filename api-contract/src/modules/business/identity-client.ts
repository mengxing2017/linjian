import { requestResource, setCsrf } from '../../http/browser-client'
import { part } from './paths'
import type { Row, Session } from './types'
import type { Cancellation } from '../../http/client'
import type { AdminLoginInput, AdminLoginCaptcha } from '../identity/types'
export const identity = {
  adminLoginCaptcha: (signal?: Cancellation) => requestResource<AdminLoginCaptcha>('/api/v1/auth/admin-login-captchas', 'POST', {}, signal),
  async session() {
    const v = await requestResource<Session>('/api/v1/auth/session')
    setCsrf(v.csrf)
    return v
  },
  async login(input: AdminLoginInput) {
    const v = await requestResource<Session>('/api/v1/auth/sessions', 'POST', input)
    setCsrf(v.csrf)
    return v
  },
  async logout() {
    await requestResource('/api/v1/auth/session', 'DELETE')
    setCsrf('')
  },
  profile: (display_name: string) => requestResource('/api/v1/profile', 'PUT', { display_name }),
  accounts: () => requestResource<Row[]>('/api/v1/accounts'),
  create: (body: { username: string; display_name: string; password: string }) =>
    requestResource<Row>('/api/v1/accounts', 'POST', body),
  update: (id: string, body: { display_name: string; active: boolean }) =>
    requestResource(`/api/v1/accounts/${part(id)}`, 'PUT', body),
  reset: (id: string, password: string) =>
    requestResource(`/api/v1/accounts/${part(id)}/password`, 'POST', { username: '', password }),
}
