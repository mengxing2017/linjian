import type { MiniappCredentials } from '../src/features/identity/api/contract'

export function sessionCredentials(access = 'a'): MiniappCredentials {
  return {
    id: 'current',
    access_token: access.repeat(64),
    access_expires_at: new Date(Date.now() + 7200_000).toISOString(),
    refresh_token: 'b'.repeat(64),
    refresh_idle_expires_at: new Date(Date.now() + 180 * 86400_000).toISOString(),
    family_expires_at: new Date(Date.now() + 365 * 86400_000).toISOString(),
    family_id: 'family',
    user: {
      id: 'u',
      username: 'member',
      display_name: '成员',
      bound_school_id: 's',
      grants: [],
      platform_admin: false,
    },
  }
}
