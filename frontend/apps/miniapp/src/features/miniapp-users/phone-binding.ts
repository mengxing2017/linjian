import { computed, ref, shallowRef } from 'vue'
import type { miniappUserApi, PhoneBinding } from './api'

interface Environment {
  api: Pick<typeof miniappUserApi, 'phoneBinding' | 'bindPhone' | 'revokePhone'>
  key: () => string
  uuid: () => string
  confirm: (message: string) => Promise<boolean>
  failure: (cause: unknown) => string
  notify: (message: string) => void
}

export function createPhoneBinding(env: Environment) {
  const binding = shallowRef<PhoneBinding>()
  const visible = ref(false)
  const operation = ref<'read' | 'bind' | 'revoke'>()
  const busy = computed(() => !!operation.value)
  const reading = computed(() => operation.value === 'read')
  const error = ref('')
  const issue = ref<'status' | 'cancelled' | 'incomplete' | 'unsupported' | 'verification'>()
  let generation = 0
  let disposed = false
  function token() {
    const turn = generation
    const scope = env.key()
    return () => !disposed && turn === generation && scope === env.key()
  }
  function reset() {
    generation++
    binding.value = undefined
    visible.value = false
    operation.value = undefined
    clearIssue()
  }
  function clearIssue() {
    error.value = ''
    issue.value = undefined
  }
  function close() { generation++; visible.value = false; operation.value = undefined; clearIssue() }
  function readFailure(cause: unknown) { issue.value = 'status'; error.value = env.failure(cause) }
  async function refresh() {
    const current = token()
    const value = await env.api.phoneBinding()
    if (!current()) return false
    binding.value = value
    return true
  }
  async function open() {
    if (busy.value || disposed) return
    visible.value = true
    clearIssue()
    operation.value = 'read'
    const current = token()
    try { await refresh() }
    catch (cause) { if (current()) readFailure(cause) }
    finally { if (current()) operation.value = undefined }
  }
  async function ensure() {
    if (busy.value || disposed) return false
    const current = token()
    operation.value = 'read'
    clearIssue()
    try {
      if (!await refresh() || !current()) return false
      if (binding.value?.status === 'verified') return true
      visible.value = true
      return false
    } catch (cause) {
      if (current()) { visible.value = true; readFailure(cause) }
      return false
    } finally { if (current()) operation.value = undefined }
  }
  async function authorize(event: { detail: { code?: string; errMsg?: string } }) {
    if (busy.value || !visible.value || disposed) return
    if (!binding.value || issue.value === 'status') return
    if (!event.detail.code) {
      const reason = event.detail.errMsg ?? ''
      issue.value = /\buser\s+(?:deny|cancel(?:led|ed)?)\b/i.test(reason) ? 'cancelled'
        : /\b(?:not supported|unsupported)\b|不支持/i.test(reason) ? 'unsupported' : 'incomplete'
      error.value = '未完成授权，暂不验证仍可继续浏览。需要发布时可再次验证。'
      return
    }
    const current = token()
    const revision = binding.value.revision
    const replacing = binding.value.status === 'verified'
    operation.value = 'bind'
    clearIssue()
    try {
      const value = await env.api.bindPhone({ code: event.detail.code, request_id: env.uuid(), revision, notice_version: 'linjian-phone-v1' })
      if (!current()) return
      binding.value = value
      if (value.status === 'verified') {
        visible.value = false
        env.notify(replacing ? '验证完成，请确认后再提交' : '验证完成，请返回确认操作')
      } else {
        issue.value = 'verification'
        error.value = '绑定状态已变化，请重新读取后验证'
      }
    } catch (cause) {
      if (!current()) return
      issue.value = 'verification'
      error.value = env.failure(cause)
      try {
        await refresh()
        if (current() && binding.value?.status === 'verified' && binding.value.revision > revision) {
          visible.value = false
          clearIssue()
          env.notify(replacing ? '手机号已验证，请确认后再提交' : '验证完成，请返回确认操作')
        }
      } catch (readCause) { if (current()) readFailure(readCause) }
    } finally { if (current()) operation.value = undefined }
  }
  async function revoke() {
    if (busy.value || !binding.value || disposed) return
    const current = token()
    if (!await env.confirm('撤回绑定将停止普通用户发布、评论和点赞，仍可登录浏览。确认撤回并删除当前绑定号码？') || !current()) return
    operation.value = 'revoke'
    clearIssue()
    try {
      const value = await env.api.revokePhone(binding.value.revision)
      if (!current()) return
      binding.value = value
      env.notify('已撤回绑定，仍可继续浏览')
    } catch (cause) { if (current()) { issue.value = 'verification'; error.value = env.failure(cause) } }
    finally { if (current()) operation.value = undefined }
  }
  return { binding, visible, busy, reading, error, issue, refresh, open, ensure, authorize, revoke, close, reset, dispose() { reset(); disposed = true } }
}
