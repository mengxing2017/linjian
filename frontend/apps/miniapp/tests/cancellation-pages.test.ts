import { wechatLoginCode } from '../src/app/wechat-login'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { component, findAll, mount, tap, text, type TestNode } from './support/vue-component'
import { ApiError } from '../src/features/identity/api/contract'
import { cancellationKey, readCancellation, resumeCancellation, saveCancellation } from '../src/features/identity/cancellation-record'

const input = { challenge: 'a'.repeat(64), request_key: 'key', confirmation_text: '确认注销', notice_version: 'linjian-cancellation-v1' }
const receipt = { id: 'request', state: 'closing' as const, phase: 'processing' as const, created_at: '', completed_at: null }
let storage: Map<string, unknown>
beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('document', { activeElement: null })
  vi.stubGlobal('uni', {
    getStorageSync: vi.fn(key => storage.get(key)),
    setStorageSync: vi.fn((key, value) => storage.set(key, value)),
    removeStorageSync: vi.fn(key => storage.delete(key)),
    login: vi.fn().mockResolvedValue({ code: 'wechat' }),
    reLaunch: vi.fn().mockResolvedValue(undefined),
    setClipboardData: vi.fn(),
  })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
const settle = async () => { for (let i = 0; i < 12; i++) await nextTick() }
function button(root: TestNode, label: string) { return findAll(root, node => node.type === 'button' && text(node) === label)[0] }
function acknowledge(root: TestNode) {
  const group = findAll(root, node => node.type === 'checkbox-group')[0]
  const change = group.props.onChange as (event: { detail: { value: string[] } }) => void
  change({ detail: { value: ['acknowledged'] } })
}
function typeConfirmation(root: TestNode, value: string) {
  const field = findAll(root, node => node.type === 'input')[0]
  const update = field.props['onUpdate:modelValue'] as (value: string) => void
  update(value)
}

it('copies only the receipt ID and removes it when the lookup expires', async () => {
  vi.useFakeTimers()
  const state = setup(), mounted = state.result()
  saveCancellation({ input, accountScope: 'account', expiresAt: Date.now() + 3000, receipt })
  await mounted.exposed.value.show()
  await settle()
  expect(text(mounted.root)).toContain('注销回执编号：request')
  tap(button(mounted.root, '复制回执编号'))
  expect(uni.setClipboardData).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ data: receipt.id }))
  await vi.advanceTimersByTimeAsync(3000)
  await settle()
  expect(button(mounted.root, '复制回执编号')).toBeUndefined()
  expect(text(mounted.root)).not.toContain(receipt.id)
  mounted.unmount()
})
function setup() {
  const user = { id: 'account', display_name: '成员', bound_school_id: 'school' }
  const session = reactive({ user, state: 'authenticated' })
  const listeners = new Set<() => void>()
  const credentials = { revision: 1, subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) } }
  const cancellationAccount = () => session.user?.id ?? ''
  const clearCancellationAccount = vi.fn()
  const restoreSession = vi.fn().mockResolvedValue(undefined)
  const identityApi = {
    cancellationChallenge: vi.fn().mockResolvedValue({ challenge: input.challenge, notice_version: input.notice_version, expires_in: 300 }),
    cancelAccount: vi.fn().mockResolvedValue(receipt),
    cancellationStatus: vi.fn().mockResolvedValue(receipt),
  }
  const submission = vi.fn()
  const records = { cancellationKey, readCancellation, saveCancellation }
  const dependencies = {
    './api': { ApiError, identityApi },
    '../../app/credentials': { credentials },
    '../../app/wechat-login': { wechatLoginCode },
    './session': { session, restoreSession },
    '../school-context/context': { schoolContext: { school: { name: '测试学校' } } },
    './cancellation-account': { cancellationAccount, clearCancellationAccount },
    './cancellation-record': records,
  }
  const cancellation = () => mount(component(new URL('../src/pages/user/features/identity/CancelAccount.vue', import.meta.url), dependencies), { onSubmission: submission })
  const result = () => mount(component(new URL('../src/pages/user/features/identity/CancellationResult.vue', import.meta.url), dependencies))
  return { cancellation, result, identityApi, session, credentials, restoreSession, submission, clearCancellationAccount, listeners }
}
async function confirm(mounted: ReturnType<typeof mount>) {
  const verify = button(mounted.root, '验证微信身份') ?? button(mounted.root, '重新验证微信身份')
  tap(verify)
  await settle()
  acknowledge(mounted.root)
  typeConfirmation(mounted.root, '确认注销')
  await settle()
}
it('requires explicit verification, acknowledgement and full text, then opens only the result page', async () => {
  const state = setup(), mounted = state.cancellation()
  await mounted.exposed.value.show()
  expect(state.identityApi.cancellationChallenge).not.toHaveBeenCalled()
  expect(text(mounted.root)).toContain('注销后无法恢复')
  expect(text(mounted.root)).toContain('不继承旧帖管理权')
  expect(text(mounted.root)).not.toContain('微信注册禁令')
  expect(findAll(mounted.root, node => node.type === 'input')).toHaveLength(0)
  expect(button(mounted.root, '永久注销此账号')).toBeUndefined()
  tap(button(mounted.root, '查看数据处理与人工办理说明+'))
  await settle()
  expect(text(mounted.root)).toContain('微信注册禁令')
  expect(button(mounted.root, '联系平台申请人工办理').props['open-type']).toBe('contact')
  tap(button(mounted.root, '验证微信身份'))
  await settle()
  expect(text(mounted.root)).toContain('已验证当前微信身份')
  expect(button(mounted.root, '永久注销此账号').props.disabled).toBe(true)
  typeConfirmation(mounted.root, '确认注销')
  await settle()
  expect(button(mounted.root, '永久注销此账号').props.disabled).toBe(true)
  acknowledge(mounted.root)
  typeConfirmation(mounted.root, '确认')
  await settle()
  expect(button(mounted.root, '永久注销此账号').props.disabled).toBe(true)
  typeConfirmation(mounted.root, ' 确认注销 ')
  await settle()
  expect(button(mounted.root, '永久注销此账号').props.disabled).toBe(false)
  tap(button(mounted.root, '永久注销此账号'))
  tap(button(mounted.root, '永久注销此账号'))
  await settle()
  expect(state.identityApi.cancelAccount).toHaveBeenCalledOnce()
  expect(state.restoreSession).toHaveBeenCalledTimes(2)
  expect(readCancellation('account')?.receipt).toEqual(receipt)
  expect(state.submission).toHaveBeenCalledWith(true)
  expect(uni.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/cancellationResult' })
  expect(text(mounted.root)).not.toContain('永久注销此账号')
  mounted.unmount()
})
it('preserves the original query capability after a lost response without resending', async () => {
  const state = setup(), mounted = state.cancellation()
  state.identityApi.cancelAccount.mockRejectedValue(new Error('timeout'))
  await confirm(mounted)
  tap(button(mounted.root, '永久注销此账号')); await settle()
  expect(readCancellation('account')?.input.challenge).toBe(input.challenge)
  expect(uni.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/cancellationResult' })
  expect(state.clearCancellationAccount).not.toHaveBeenCalled()
  expect(state.identityApi.cancelAccount).toHaveBeenCalledOnce()
  mounted.unmount()
})
it('drops rejected requests and restores authentication checking', async () => {
  const state = setup(), mounted = state.cancellation()
  state.identityApi.cancelAccount.mockRejectedValue(new ApiError(403, 'forbidden', '身份不匹配'))
  await confirm(mounted)
  tap(button(mounted.root, '永久注销此账号')); await settle()
  expect(readCancellation('account')).toBeUndefined()
  expect(state.submission).toHaveBeenLastCalledWith(false)
  expect(text(mounted.root)).toContain('身份不匹配')
  expect(uni.reLaunch).not.toHaveBeenCalled()
  mounted.unmount()
})
it('expires confirmation and invalidates it when the page hides', async () => {
  vi.useFakeTimers()
  const state = setup(), mounted = state.cancellation()
  await confirm(mounted)
  await vi.advanceTimersByTimeAsync(300_001)
  expect(button(mounted.root, '永久注销此账号')).toBeUndefined()
  expect(text(mounted.root)).toContain('本人验证已过期')
  await confirm(mounted)
  mounted.exposed.value.hide()
  await settle()
  expect(button(mounted.root, '永久注销此账号')).toBeUndefined()
  expect(findAll(mounted.root, node => node.type === 'input')).toHaveLength(0)
  mounted.unmount()
})
it('clears confirmation when returning to read the impact again', async () => {
  const state = setup(), mounted = state.cancellation()
  await confirm(mounted)
  tap(button(mounted.root, '返回查看注销后果')); await settle()
  expect(button(mounted.root, '永久注销此账号')).toBeUndefined()
  expect(findAll(mounted.root, node => node.type === 'input')).toHaveLength(0)
  expect(state.identityApi.cancelAccount).not.toHaveBeenCalled()
  tap(button(mounted.root, '验证微信身份')); await settle()
  expect(findAll(mounted.root, node => node.type === 'checkbox')[0].props.checked).toBe(false)
  expect(button(mounted.root, '永久注销此账号').props.disabled).toBe(true)
  expect(state.identityApi.cancellationChallenge).toHaveBeenCalledTimes(2)
  mounted.unmount()
})
it('does not submit when the verification expires while restoring the session', async () => {
  vi.useFakeTimers()
  const state = setup(), mounted = state.cancellation()
  await confirm(mounted)
  let restore!: () => void
  state.restoreSession.mockReturnValueOnce(new Promise<void>(resolve => { restore = resolve }))
  tap(button(mounted.root, '永久注销此账号')); await settle()
  expect(button(mounted.root, '正在提交…').props.disabled).toBe(true)
  await vi.advanceTimersByTimeAsync(300_001)
  restore(); await settle()
  expect(state.identityApi.cancelAccount).not.toHaveBeenCalled()
  expect(readCancellation('account')).toBeUndefined()
  expect(text(mounted.root)).toContain('本人验证已过期')
  mounted.unmount()
})
it('hides a completed verification immediately on a credential change', async () => {
  const state = setup(), mounted = state.cancellation()
  await confirm(mounted)
  state.session.user = { ...state.session.user, id: 'new-account' }; state.credentials.revision++
  for (const listener of state.listeners) listener()
  await settle()
  expect(findAll(mounted.root, node => node.type === 'input')).toHaveLength(0)
  expect(button(mounted.root, '验证微信身份')).toBeDefined()
  expect(state.identityApi.cancelAccount).not.toHaveBeenCalled()
  mounted.unmount()
})
it('does not use verification from another account or adopt a late verification result', async () => {
  const state = setup(), mounted = state.cancellation()
  let finish!: (value: unknown) => void
  state.identityApi.cancellationChallenge.mockReturnValue(new Promise(resolve => { finish = resolve }))
  tap(button(mounted.root, '验证微信身份')); await settle()
  state.session.user = { ...state.session.user, id: 'new-account' }; state.credentials.revision++
  finish({ challenge: input.challenge, notice_version: input.notice_version, expires_in: 300 }); await settle()
  expect(button(mounted.root, '永久注销此账号')).toBeUndefined()
  expect(state.identityApi.cancelAccount).not.toHaveBeenCalled()
  mounted.unmount()
})
it('queries a previously submitted request without exposing anonymous write operations', async () => {
  saveCancellation({ input, accountScope: 'account', expiresAt: Date.now() + 60_000 })
  const state = setup(), mounted = state.result()
  await mounted.exposed.value.show(); await settle()
  expect(state.identityApi.cancellationStatus).toHaveBeenCalledWith(input.challenge)
  expect(state.identityApi.cancellationChallenge).not.toHaveBeenCalled()
  expect(state.identityApi.cancelAccount).not.toHaveBeenCalled()
  expect(state.clearCancellationAccount).toHaveBeenCalledWith('account')
  expect(text(mounted.root)).toContain('旧账号注销已生效')
  tap(button(mounted.root, '返回登录')); await settle()
  expect(resumeCancellation('account')).toBe(false)
  expect(readCancellation('account')).toBeDefined()
  mounted.unmount()
})
it('does not query or clear another account and expires only invalid records', async () => {
  saveCancellation({ input, accountScope: 'old-account', expiresAt: Date.now() + 60_000 })
  expect(resumeCancellation('account')).toBe(false)
  const state = setup(), mounted = state.result()
  await mounted.exposed.value.show()
  expect(state.identityApi.cancellationStatus).not.toHaveBeenCalled()
  expect(state.clearCancellationAccount).not.toHaveBeenCalled()
  expect(storage.has(cancellationKey)).toBe(true)
  saveCancellation({ input, accountScope: 'old-account', expiresAt: Date.now() - 1 })
  expect(readCancellation('')).toBeUndefined()
  expect(storage.has(cancellationKey)).toBe(false)
  mounted.unmount()
})
it('keeps a confirmed receipt on query failure and clears its revoked local session', async () => {
  saveCancellation({ input, receipt, accountScope: 'account', expiresAt: Date.now() + 60_000 })
  const state = setup(), mounted = state.result()
  state.identityApi.cancellationStatus.mockRejectedValue(new Error('offline'))
  await mounted.exposed.value.show(); await settle()
  expect(text(mounted.root)).toContain('旧账号注销已生效')
  expect(text(mounted.root)).toContain('offline')
  expect(state.clearCancellationAccount).toHaveBeenCalledWith('account')
  mounted.unmount()
})

it('hides an already rendered result immediately when another account logs in', async () => {
  saveCancellation({ input, receipt, accountScope: 'account', expiresAt: Date.now() + 60_000 })
  const state = setup(), mounted = state.result()
  state.identityApi.cancellationStatus.mockReturnValue(new Promise(() => {}))
  void mounted.exposed.value.show(); await settle()
  expect(text(mounted.root)).toContain('旧账号注销已生效')
  state.session.user = { ...state.session.user, id: 'new-account' }
  for (const listener of state.listeners) listener()
  await settle()
  expect(text(mounted.root)).not.toContain('旧账号注销已生效')
  expect(text(mounted.root)).toContain('账号已切换')
  mounted.unmount()
})

it('discards anonymous old cancellation records instead of querying them', async () => {
  saveCancellation({ input, accountScope: '', expiresAt: Date.now() + 60_000 })
  expect(readCancellation('')).toBeUndefined()
  expect(storage.has(cancellationKey)).toBe(false)
  const state = setup()
  state.session.user = null as unknown as typeof state.session.user
  const mounted = state.result()
  await mounted.exposed.value.show(); await settle()
  expect(state.identityApi.cancellationStatus).not.toHaveBeenCalled()
  expect(state.identityApi.cancelAccount).not.toHaveBeenCalled()
  mounted.unmount()
})
it('does not remove a newly switched account pending record when the old submission is rejected late', async () => {
  const state = setup(), mounted = state.cancellation()
  let reject!: (reason: unknown) => void
  state.identityApi.cancelAccount.mockReturnValue(new Promise((_resolve, failure) => { reject = failure }))
  await confirm(mounted)
  tap(button(mounted.root, '永久注销此账号')); await settle()
  expect(button(mounted.root, '正在提交…').props.disabled).toBe(true)
  expect(findAll(mounted.root, node => node.type === 'input')[0].props.disabled).toBe(true)
  state.session.user = { ...state.session.user, id: 'new-account' }; state.credentials.revision++
  const replacement = { input: { ...input, challenge: 'b'.repeat(64) }, accountScope: 'new-account', expiresAt: Date.now() + 60_000 }
  saveCancellation(replacement)
  reject(new ApiError(403, 'forbidden', 'denied')); await settle()
  expect(readCancellation('new-account')).toEqual(replacement)
  expect(uni.reLaunch).not.toHaveBeenCalled()
  mounted.unmount()
})
it('keeps only the result navigation available if navigation fails after the server accepts', async () => {
  const state = setup(), mounted = state.cancellation()
  vi.mocked(uni.reLaunch).mockRejectedValueOnce(new Error('navigation failed'))
  await confirm(mounted)
  tap(button(mounted.root, '永久注销此账号')); await settle()
  expect(text(mounted.root)).toContain('结果页未能打开')
  expect(button(mounted.root, '永久注销此账号')).toBeUndefined()
  tap(button(mounted.root, '查询注销结果')); await settle()
  expect(state.identityApi.cancelAccount).toHaveBeenCalledOnce()
  expect(uni.reLaunch).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('releases cancellation verification when WeChat login never returns a callback', async () => {
  vi.useFakeTimers()
  const state = setup(), mounted = state.cancellation()
  vi.mocked(uni.login).mockReturnValue(new Promise(() => {}))
  tap(button(mounted.root, '验证微信身份')); await settle()
  expect(button(mounted.root, '正在验证…').props.disabled).toBe(true)
  expect(findAll(mounted.root, node => node.type === 'input')).toHaveLength(0)
  await vi.advanceTimersByTimeAsync(10000); await settle()
  expect(text(mounted.root)).toContain('微信登录超时')
  expect(button(mounted.root, '重新验证微信身份').props.disabled).toBe(false)
  expect(state.identityApi.cancellationChallenge).not.toHaveBeenCalled()
  mounted.unmount()
})
