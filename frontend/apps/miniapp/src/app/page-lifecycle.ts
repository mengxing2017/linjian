import { shallowRef, ref, nextTick, onUnmounted, watch } from 'vue'
import { restoreSession, session } from '../features/identity/session'
import { credentials } from './credentials'
import { resumeCancellation } from '../features/identity/cancellation-record'
import { redirectToLogin } from './auth-navigation'
import { saveReturnTarget, validPostTarget } from '../features/identity/return-target'
import {
  onReady,
  onShow,
  onHide,
  onPullDownRefresh,
  onReachBottom,
  onShareAppMessage,
  onLoad,
} from '@dcloudio/uni-app'
interface Screen {
  show?: () => void | Promise<void>
  hide?: () => void
  refresh?: () => void | Promise<void>
  loadMore?: () => void | Promise<void>
  share?: (event?: { from?: string; target?: { dataset?: Record<string, unknown> } }) => { title: string; path: string; imageUrl?: string }
}
export function useProtectedScreen(share = false, suspend = () => false, accountOnly = false) {
  const screen = shallowRef<Screen>()
  const allowed = ref(false)
  const checking = ref(false)
  const error = ref('')
  let generation = 0, visible = true, dispatched = false
  let entering: Promise<void> | undefined
  const stop = credentials.subscribe(() => {
    if (suspend()) return
    generation++
    allowed.value = false
    entering = undefined
    dispatched = false
    if (visible) void enter()
  })
  onUnmounted(() => { visible = false; generation++; stop() })
  onLoad(query => {
    if (share && validPostTarget(String(query?.school ?? ''), String(query?.id ?? ''))) saveReturnTarget(String(query?.school), String(query?.id), String(query?.comment ?? ''), String(query?.intent ?? ''))
  })
  let prepared = false
  async function dispatch() {
    if (!visible || !allowed.value || !prepared || dispatched || !screen.value) return
    dispatched = true
    const turn = generation
    try { await screen.value.show?.() }
    catch (failure) { if (turn === generation) reportFailure(failure) }
  }
  watch(screen, () => { void dispatch() }, { flush: 'post' })
  function enter() {
    if (entering) return entering
    const turn = ++generation
    const current = () => turn === generation && visible
    const goLogin = async () => {
      if (suspend()) return
      try { await redirectToLogin() }
      catch { if (current()) error.value = '登录页未能打开，请重试' }
    }
    prepared = false
    checking.value = true
    error.value = ''
    const operation = (async () => {
      try {
        await Promise.resolve()
        if (!current()) return
        let pendingCancellation = false
        try { pendingCancellation = resumeCancellation(credentials.bundle?.user.id ?? session.user?.id ?? '') }
        catch { /* A storage failure must not prevent ordinary authentication checks. */ }
        if (pendingCancellation) {
          dispatched = true
          await uni.reLaunch({ url: '/pages/user/cancellationResult' })
          return
        }
        if (credentials.token) await restoreSession()
        if (!current()) return
        if (!credentials.token || !session.user || (!accountOnly && !session.user.bound_school_id)) {
          allowed.value = false
          if (credentials.token) { credentials.clear(); return }
          await goLogin()
          return
        }
        allowed.value = true
        await nextTick()
        if (current()) { prepared = true; await dispatch() }
      } catch (failure) {
        if (!current()) return
        allowed.value = false
        if (credentials.token) {
          error.value = failure instanceof Error ? failure.message : '登录状态检查失败，请检查网络后重试'
        } else {
          await goLogin()
        }
      } finally {
        if (current()) checking.value = false
      }
    })()
    entering = operation
    const finish = () => { if (entering === operation) entering = undefined }
    void operation.then(finish, finish)
    return entering
  }
  onReady(() => { if (!dispatched) void enter() })
  onShow(() => { visible = true; void enter() })
  onHide(() => { visible = false; generation++; checking.value = false; entering = undefined; dispatched = false; screen.value?.hide?.() })
  function reportFailure(failure: unknown) {
    if (visible && allowed.value) uni.showToast({ title: failure instanceof Error ? failure.message : '页面加载失败，请重试', icon: 'none' })
  }
  onPullDownRefresh(() => {
    void Promise.resolve().then(() => allowed.value ? screen.value?.refresh?.() : enter())
      .catch(reportFailure).finally(() => uni.stopPullDownRefresh())
  })
  onReachBottom(() => { if (allowed.value) void Promise.resolve().then(() => screen.value?.loadMore?.()).catch(reportFailure) })
  if (share) onShareAppMessage(event => visible && allowed.value ? screen.value?.share?.(event) ?? { title: '校园社区', path: '/pages/user/login' } : { title: '校园社区', path: '/pages/user/login' })
  return { screen, allowed, checking, error, retry: () => { dispatched = false; return enter() } }
}
/** Uni page hooks belong to registered page wrappers, not child components. */
export function useScreen(share = false) {
  const screen = shallowRef<Screen>()
  let pendingShow = false
  let dispatched = false
  let visible = true
  function dispatchPublic() {
    if (screen.value && visible && (pendingShow || !dispatched)) {
      pendingShow = false
      dispatched = true
      try { void Promise.resolve(screen.value.show?.()).catch(reportPublicFailure) } catch (failure) { reportPublicFailure(failure) }
    }
  }
  function reportPublicFailure(failure: unknown) { if (visible) uni.showToast({ title: failure instanceof Error ? failure.message : '页面加载失败，请重试', icon: 'none' }) }
  watch(screen, dispatchPublic, { flush: 'post' })
  onReady(dispatchPublic)
  onShow(() => {
    visible = true
    if (!screen.value) { pendingShow = true; return }
    dispatched = false
    dispatchPublic()
  })
  onHide(() => { visible = false; dispatched = false; pendingShow = false; screen.value?.hide?.() })
  onPullDownRefresh(() => {
    void Promise.resolve().then(() => screen.value?.refresh?.()).catch(reportPublicFailure).finally(() => uni.stopPullDownRefresh())
  })
  onReachBottom(() => {
    void Promise.resolve().then(() => screen.value?.loadMore?.()).catch(reportPublicFailure)
  })
  if (share)
    onShareAppMessage(
      event => visible ? screen.value?.share?.(event) ?? { title: 'Linjian', path: '/pages/index/index' } : { title: 'Linjian', path: '/pages/index/index' },
    )
  return screen
}
