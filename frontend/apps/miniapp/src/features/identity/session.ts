import { reactive } from 'vue'
import { clearReturnTarget } from './return-target'
import { credentials, validCredentials } from '../../app/credentials'
import { redirectToLogin } from '../../app/auth-navigation'
import { wechatLoginCode } from '../../app/wechat-login'
import { createCancellation } from '../../shared/cancellation'
import { identityApi, type User, type OnboardingResult, type OnboardingReady } from './api'
import { clearHomeFeed } from '../community/home-feed-cache'
type SessionState =
  | 'guest'
  | 'restoring'
  | 'authenticated'
  | 'refreshing'
  | 'offline-recoverable'
  | 'interaction-required'
  | 'blocked'
export const session = reactive({
  user: null as User | null,
  ready: false,
  busy: false,
  error: '',
  state: 'guest' as SessionState,
})
let restoring: Promise<void> | undefined
let restoreEpoch = -1
let loggingIn: Promise<OnboardingResult> | undefined
credentials.subscribe(() => {
  session.user = null
  session.ready = false
  session.state = credentials.token ? 'restoring' : 'guest'
})
credentials.subscribeRenewed((value) => {
  session.user = value.user
  session.state = 'authenticated'
})
export async function restoreSession(force = false) {
  if (restoring && restoreEpoch === credentials.revision) return restoring
  if (session.ready && !force && !credentials.needsRefresh()) return
  if (!restoring || restoreEpoch !== credentials.revision) {
    restoreEpoch = credentials.revision
    const operation = (async () => {
      if (!credentials.token) {
        session.ready = true
        session.state = 'guest'
        return
      }
      const revision = credentials.revision
      session.state = credentials.needsRefresh() ? 'refreshing' : 'restoring'
      try {
        const value = await identityApi.session()
        if (revision === credentials.revision) {
          if (!value.user.bound_school_id) {
            credentials.clear()
            throw new Error('请重新登录并完成入驻')
          }
          session.user = value.user
          session.state = 'authenticated'
          session.error = ''
        }
      } catch (error) {
        if (revision === credentials.revision || !credentials.token) {
          session.error = error instanceof Error ? error.message : '恢复登录失败'
          const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
          session.state = credentials.token
            ? 'offline-recoverable'
            : ['session_revoked', 'refresh_reused', 'miniapp_user_banned'].includes(String(code))
              ? 'blocked'
              : 'interaction-required'
        }
        throw error
      } finally {
        if (revision === credentials.revision || !credentials.token)
          session.ready = session.state === 'authenticated' || !credentials.token
      }
    })().finally(() => {
      if (restoring === operation) restoring = undefined
    })
    restoring = operation
  }
  return restoring
}
export function startLogin() {
  if (!loggingIn)
    loggingIn = (async () => {
      session.busy = true
      session.error = ''
      const revision = credentials.revision
      const cancellation = createCancellation()
      const stop = credentials.subscribe(() => cancellation.abort())
      try {
        const code = await wechatLoginCode(cancellation.signal)
        if (revision !== credentials.revision) throw new Error('登录操作已取消')
        const value = await identityApi.startOnboarding(code)
        if (revision !== credentials.revision) throw new Error('登录操作已取消')
        return value
      } catch (error) {
        if (revision === credentials.revision) session.error = error instanceof Error ? error.message : '登录失败'
        throw error
      } finally {
        stop()
        session.busy = false
      }
    })().finally(() => {
      loggingIn = undefined
    })
  return loggingIn
}
export function acceptLogin(value: OnboardingReady) {
  if (value.state !== 'ready' || !value.user.bound_school_id) throw new Error('入驻尚未完成')
  if (!validCredentials(value)) throw new Error('登录凭据格式不合法')
  credentials.accept(value)
  session.user = value.user
  session.ready = true
  session.state = 'authenticated'
  session.error = ''
}
export async function login() {
  await redirectToLogin()
}
export async function refreshUser(current: () => boolean = () => true) {
  const revision = credentials.revision
  const value = await identityApi.session()
  if (revision === credentials.revision && current()) session.user = value.user
}
export async function logout() {
  const user = session.user?.id ?? ''
  const refresh = credentials.refreshToken
  let storageError: unknown
  try {
    clearReturnTarget()
  } catch (error) {
    storageError = error
  }
  try {
    credentials.clear()
  } catch (error) {
    storageError = error
  }
  clearHomeFeed()
  const epoch = credentials.revision
  try {
    if (refresh) await identityApi.logoutMiniapp(refresh)
    if (storageError) throw storageError
  } finally {
    if (epoch === credentials.revision) {
      try {
        const prefixes = [`linjian:miniapp:home-popup:${user}:`, `linjian:miniapp:home-popup:auto:${user}:`]
        for (const key of uni.getStorageInfoSync().keys)
          if (prefixes.some(prefix => key.startsWith(prefix))) uni.removeStorageSync(key)
      } catch {
        session.error = '本地缓存清理失败'
      }
      session.ready = true
      session.state = 'guest'
    }
  }
}
export function requireLogin() {
  if (!credentials.token) {
    void redirectToLogin().catch(() => uni.showToast({ title: '登录页未能打开，请重试', icon: 'none' }))
    return false
  }
  if (!session.ready || (restoring && restoreEpoch === credentials.revision) || credentials.needsRefresh()) {
    void restoreSession()
      .catch(() => {})
    return false
  }
  if (!session.user?.bound_school_id) {
    void redirectToLogin().catch(() => uni.showToast({ title: '登录页未能打开，请重试', icon: 'none' }))
    return false
  }
  return true
}
