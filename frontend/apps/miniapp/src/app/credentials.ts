import type { MiniappCredentials } from '../features/identity/api/contract'

const KEY = 'linjian:miniapp:session:v2'
let token = ''
let revision = 0
let generation = 0
let bundle: MiniappCredentials | undefined
let pendingRequestKey = ''
let reauthenticating = false
const listeners = new Set<() => void>()
const renewed = new Set<(value: MiniappCredentials) => void>()

export function validCredentials(value: unknown): value is MiniappCredentials {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<MiniappCredentials>
  return (
    typeof candidate.access_token === 'string' &&
    /^[0-9a-f]{64}$/i.test(candidate.access_token) &&
    typeof candidate.refresh_token === 'string' &&
    /^[0-9a-f]{64}$/i.test(candidate.refresh_token) &&
    typeof candidate.family_id === 'string' &&
    !!candidate.family_id &&
    !!candidate.user &&
    typeof candidate.user.id === 'string' &&
    typeof candidate.user.bound_school_id === 'string' &&
    Array.isArray(candidate.user.grants) &&
    [
      candidate.access_expires_at,
      candidate.refresh_idle_expires_at,
      candidate.family_expires_at,
    ].every((date) => typeof date === 'string' && Number.isFinite(Date.parse(date)))
  )
}

function persist(value: MiniappCredentials, key = '', reauthenticate = false) {
  uni.setStorageSync(KEY, {
    version: 2,
    credentials: value,
    pendingRequestKey: key,
    reauthenticating: reauthenticate,
  })
}

export const credentials = {
  get token() {
    return token
  },
  get revision() {
    return revision
  },
  get generation() {
    return generation
  },
  get bundle() {
    return bundle
  },
  get refreshToken() {
    return bundle?.refresh_token ?? ''
  },
  get reauthenticating() {
    return reauthenticating
  },
  restore() {
    const saved: unknown = uni.getStorageSync(KEY)
    bundle = undefined
    pendingRequestKey = ''
    reauthenticating = false
    token = ''
    if (
      saved &&
      typeof saved === 'object' &&
      'version' in saved &&
      saved.version === 2 &&
      'credentials' in saved &&
      validCredentials(saved.credentials)
    ) {
      bundle = saved.credentials
      token = bundle.access_token
      if ('pendingRequestKey' in saved && typeof saved.pendingRequestKey === 'string')
        pendingRequestKey = saved.pendingRequestKey
      reauthenticating =
        'reauthenticating' in saved && saved.reauthenticating === true && !!pendingRequestKey
    }
  },
  clear() {
    token = ''
    bundle = undefined
    pendingRequestKey = ''
    reauthenticating = false
    revision++
    generation++
    try {
      uni.removeStorageSync(KEY)
    } finally {
      listeners.forEach((fn) => fn())
    }
  },
  accept(value: MiniappCredentials) {
    if (!validCredentials(value)) throw new Error('登录凭据格式不合法')
    persist(value)
    bundle = value
    token = value.access_token
    pendingRequestKey = ''
    reauthenticating = false
    revision++
    generation++
    listeners.forEach((fn) => fn())
  },
  rotate(value: MiniappCredentials, epoch: number, newFamily = false) {
    if (epoch !== revision) throw new Error('登录操作已取消')
    if (
      !validCredentials(value) ||
      (bundle &&
        ((!newFamily && value.family_id !== bundle.family_id) ||
          value.user.id !== bundle.user.id ||
          value.user.bound_school_id !== bundle.user.bound_school_id))
    )
      throw new Error('续期身份不匹配')
    persist(value)
    bundle = value
    token = value.access_token
    pendingRequestKey = ''
    reauthenticating = false
    generation++
    renewed.forEach((fn) => fn(value))
  },
  requestKey() {
    if (!bundle) throw new Error('缺少恢复凭据')
    if (!pendingRequestKey) {
      const key = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
        const random = Math.floor(Math.random() * 16)
        return (character === 'x' ? random : (random & 3) | 8).toString(16)
      })
      persist(bundle, key, reauthenticating)
      pendingRequestKey = key
    }
    return pendingRequestKey
  },
  needsRefresh() {
    return (
      !!bundle &&
      (!!pendingRequestKey || Date.parse(bundle.access_expires_at) <= Date.now() + 5 * 60_000)
    )
  },
  beginReauthentication() {
    if (!bundle || !pendingRequestKey) throw new Error('缺少再认证上下文')
    persist(bundle, pendingRequestKey, true)
    reauthenticating = true
  },
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  subscribeRenewed(fn: (value: MiniappCredentials) => void) {
    renewed.add(fn)
    return () => renewed.delete(fn)
  },
}
