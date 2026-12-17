import { requestResource, setCsrf } from '../../http/browser-client'
import { part } from './paths'
import type { Row, Session } from './types'
import type { Cancellation } from '../../http/client'
import type { AdminLoginInput, AdminLoginCaptcha } from '../identity/types'
export type PlatformAdminDeleteReason = 'cannot_delete_self' | 'last_platform_admin'
export type ManagedAccount = Row & {
  can_delete?: boolean
  delete_disabled_reason?: PlatformAdminDeleteReason | null
}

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
  accounts: () => requestResource<ManagedAccount[]>('/api/v1/accounts'),
  create: (body: { username: string; display_name: string; password: string }) =>
    requestResource<Row>('/api/v1/accounts', 'POST', body),
  createPlatformAdmin: (body: { username: string; display_name: string; password: string }) =>
    requestResource<ManagedAccount>('/api/v1/platform-admins', 'POST', body),
  deletePlatformAdmin: (id: string) =>
    requestResource<null>(`/api/v1/platform-admins/${part(id)}`, 'DELETE'),
  setPlatformAdminActive: (id: string, active: boolean) =>
    requestResource<null>(`/api/v1/platform-admins/${part(id)}/status`, 'PUT', { active }),
  update: (id: string, body: { display_name: string; active: boolean }) =>
    requestResource(`/api/v1/accounts/${part(id)}`, 'PUT', body),
  reset: (id: string, password: string) =>
    requestResource(`/api/v1/accounts/${part(id)}/password`, 'POST', { username: '', password }),
}
