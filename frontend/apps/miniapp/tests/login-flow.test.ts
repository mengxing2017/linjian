import { sessionCredentials } from './session-credentials'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { createOnboarding } from '../src/pages/user/features/identity/use-onboarding'
import { nearbyCandidate } from '../src/pages/user/features/school-context/school-recommendations'
import type { OnboardingProgress, OnboardingReady } from '../src/features/identity/api'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

const documents = [{ id: 'privacy_policy' as const, kind: 'privacy_policy' as const, revision: 1, updated_at: '2026-11-24T00:00:00Z' }]
const pending: OnboardingProgress = { id: 'current', state: 'school_required', ticket: 'ticket', expires_at: '2026-11-24T00:10:00Z', first_login: false, school_id: 'school', documents, accepted: [] }
const ready: OnboardingReady = { ...sessionCredentials(), state: 'ready', user: { id: 'user', username: 'user', display_name: '成员', platform_admin: false, bound_school_id: 'school', grants: [] } }

function setup(initial = pending) {
  const identity = { onboarding: vi.fn().mockResolvedValue(ready), onboardingSchools: vi.fn().mockResolvedValue([]), cancelOnboarding: vi.fn() }
  const form = createOnboarding({ identity, documents: { list: vi.fn().mockResolvedValue(documents) }, start: vi.fn().mockResolvedValue(initial), ready: vi.fn(), requestKey: () => 'request-key' })
  const navigation = { redirectTo: vi.fn(), reLaunch: vi.fn(), canIUse: vi.fn().mockReturnValue(true) }
  const session = reactive({ user: null as null | typeof ready.user, ready: false, error: '' })
  const credentials = { token: '', revision: 1 }
  const restoreSession = vi.fn()
  const resumeReturnTarget = vi.fn().mockResolvedValue(false)
  const loadSchool = vi.fn().mockResolvedValue(true)
  const resumeCancellation = vi.fn().mockReturnValue(false)
  const redirectToLogin = vi.fn(() => navigation.reLaunch({ url: '/pages/user/login' }))
  vi.stubGlobal('uni', navigation)
  const dependencies = { './LoginShell.vue': { default: defineComponent({ setup: (_, { slots }) => () => h('view', slots.default?.()) }) }, './session': { session, restoreSession }, './onboarding-form': { form } }
  const brand = { default: defineComponent({ setup: () => () => h('view') }) }
  const login = () => mount(component(new URL('../src/pages/user/features/identity/Login.vue', import.meta.url), {
    ...dependencies,
    '../../shared/use-page': { navigate: vi.fn() },
    '../site/SiteBrand.vue': brand,
    '../../app/credentials': { credentials },
    './resume-target': { resumeReturnTarget },
    './cancellation-record': { resumeCancellation },
    '../school-context/context': { loadSchool },
  }))
  const onboarding = () => mount(component(new URL('../src/pages/user/features/identity/Onboarding.vue', import.meta.url), {
    ...dependencies,
    '../site/SiteBrand.vue': brand,
    '../miniapp-users/Avatar.vue': { default: defineComponent({ props: ['source'], setup: props => () => h('image', { src: props.source }) }) },
    '../../app/auth-navigation': { redirectToLogin },
    '../legal-documents/api': { legalTitles: { user_agreement: '用户协议', privacy_policy: '隐私政策' } },
    '../school-context/api': { schoolsApi: {} },
    '../school-context/school-recommendations': { nearbyCandidate },
    '../school-context/SchoolRecommendations.vue': { default: defineComponent({ setup: () => () => h('view') }) },
  }))
  return { form, navigation, login, onboarding, session, credentials, restoreSession, resumeReturnTarget, loadSchool, identity, resumeCancellation }
}

it('keeps returning users on the login route and completes login without school or consent controls', async () => {
  const { form, navigation, login } = setup()
  const mounted = login()
  await form.begin()
  await mounted.exposed.value.show()
  expect(navigation.redirectTo).not.toHaveBeenCalled()
  expect(findAll(mounted.root, target => ['input', 'checkbox', 'checkbox-group'].includes(target.type))).toHaveLength(0)
  mounted.unmount()
})

it('shows the server expiry for a timed ban on the login page', async () => {
  const { form, login, identity } = setup()
  identity.onboarding.mockRejectedValueOnce(Object.assign(new Error('账号已封禁'), {
    code: 'miniapp_user_banned', meta: { ban_expires_at: '2026-12-18T01:30:00+00:00' },
  }))
  const mounted = login()
  await form.begin()
  expect(text(mounted.root)).toContain('2026-12-18 09:30:00（北京时间）')
  mounted.unmount()
})

it('routes only new users to the separate onboarding page', async () => {
  const { form, navigation, login } = setup({ ...pending, first_login: true, school_id: null, state: 'consent_required' })
  const mounted = login()
  await form.begin()
  await mounted.exposed.value.show()
  expect(navigation.redirectTo).toHaveBeenCalledWith({ url: '/pages/user/onboarding' })
  expect(findAll(mounted.root, target => ['input', 'checkbox', 'checkbox-group'].includes(target.type))).toHaveLength(0)
  mounted.unmount()
})

it('hides consent controls for returning users even when school selection is still needed', async () => {
  const { form, onboarding } = setup({ ...pending, school_id: null })
  await form.begin()
  const mounted = onboarding()
  expect(text(mounted.root)).toContain('选择学校')
  expect(text(mounted.root)).not.toContain('我已阅读并同意')
  expect(findAll(mounted.root, target => ['checkbox', 'checkbox-group'].includes(target.type))).toHaveLength(0)
  mounted.unmount()
})

it('shows school selection and consent only on the first onboarding page', async () => {
  const { form, onboarding } = setup({ ...pending, first_login: true, school_id: null, state: 'consent_required' })
  await form.begin()
  const mounted = onboarding()
  expect(text(mounted.root)).toContain('选择学校')
  expect(text(mounted.root)).toContain('我已阅读并同意')
  expect(findAll(mounted.root, target => target.type === 'checkbox')).toHaveLength(1)
  mounted.unmount()
})

it.each(['none', 'agreement', 'privacy', 'both'])('only requires the shared checkbox for the %s configuration', async mode => {
  const agreement = { ...documents[0], id: 'user_agreement' as const, kind: 'user_agreement' as const }
  const configured = mode === 'none' ? [] : mode === 'agreement' ? [agreement] : mode === 'privacy' ? documents : [agreement, ...documents]
  const { form, onboarding } = setup({ ...pending, first_login: true, school_id: null, documents: configured })
  await form.begin()
  form.choose('school')
  const mounted = onboarding()
  const primary = () => findAll(mounted.root, node => node.type === 'button' && text(node) === '确认学校并入驻')[0]
  const checkboxes = findAll(mounted.root, node => node.type === 'checkbox-group')
  expect(checkboxes).toHaveLength(configured.length ? 1 : 0)
  expect(primary().props.disabled).toBe(!!configured.length)
  if (configured.length) {
    ;(checkboxes[0].props.onChange as (event: unknown) => void)({ detail: { value: ['accept'] } })
    await nextTick()
    expect(primary().props.disabled).toBe(false)
  }
  expect(text(mounted.root).includes('《用户协议》')).toBe(['agreement', 'both'].includes(mode))
  expect(text(mounted.root).includes('《隐私政策》')).toBe(['privacy', 'both'].includes(mode))
  mounted.unmount()
})

it('redirects bound users away from onboarding without showing school selection or consent', async () => {
  const { form, navigation, onboarding } = setup()
  await form.begin()
  const mounted = onboarding()
  await mounted.exposed.value.show()
  expect(navigation.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/login' })
  expect(text(mounted.root)).not.toContain('选择学校')
  expect(text(mounted.root)).not.toContain('协议与政策')
  expect(findAll(mounted.root, target => ['input', 'checkbox', 'checkbox-group'].includes(target.type))).toHaveLength(0)
  mounted.unmount()
})

it('does not offer a guest entry from the login page', () => {
  const { login } = setup()
  const mounted = login()
  expect(text(mounted.root)).not.toContain('暂不登录')
  mounted.unmount()
})

it('resumes a valid target before falling back to home for an authenticated user', async () => {
  const state = setup()
  state.credentials.token = 'valid'
  state.session.user = ready.user
  state.session.ready = true
  state.resumeReturnTarget.mockResolvedValue(true)
  const mounted = state.login()
  await mounted.exposed.value.show()
  expect(state.loadSchool).toHaveBeenCalledOnce()
  expect(state.resumeReturnTarget).toHaveBeenCalledOnce()
  expect(state.navigation.reLaunch).not.toHaveBeenCalled()
  mounted.unmount()
})

it('keeps an authenticated user on a retryable screen if school loading fails', async () => {
  const state = setup()
  state.credentials.token = 'valid'
  state.session.user = ready.user
  state.session.ready = true
  state.loadSchool.mockRejectedValueOnce(new Error('学校加载失败'))
  const mounted = state.login()
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('学校加载失败')
  expect(state.navigation.reLaunch).not.toHaveBeenCalled()
  tap(findAll(mounted.root, target => target.type === 'button')[0])
  await vi.waitFor(() => expect(state.navigation.reLaunch).toHaveBeenCalledWith({ url: '/pages/tabs/home' }))
  expect(state.credentials.token).toBe('valid')
  mounted.unmount()
})

it('returns a missing onboarding progress to the canonical login route', async () => {
  const state = setup()
  const mounted = state.onboarding()
  await mounted.exposed.value.show()
  expect(state.navigation.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/login' })
  mounted.unmount()
})

it('returns an expired onboarding ticket to login without requesting a business session', async () => {
  const state = setup({ ...pending, first_login: true, school_id: null })
  await state.form.begin()
  state.identity.onboarding.mockRejectedValueOnce({ status: 401, message: 'ticket expired' })
  const mounted = state.onboarding()
  await mounted.exposed.value.show()
  expect(state.form.progress.value).toBeUndefined()
  expect(state.navigation.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/login' })
  expect(state.restoreSession).not.toHaveBeenCalled()
  mounted.unmount()
})

it('does not navigate after the login page was hidden during school loading', async () => {
  const state = setup()
  state.credentials.token = 'valid'
  state.session.user = ready.user
  state.session.ready = true
  let finish!: (value: boolean) => void
  state.loadSchool.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const mounted = state.login()
  const pendingShow = mounted.exposed.value.show()
  await vi.waitFor(() => expect(state.loadSchool).toHaveBeenCalledOnce())
  mounted.exposed.value.hide()
  finish(true)
  await pendingShow
  expect(state.resumeReturnTarget).not.toHaveBeenCalled()
  expect(state.navigation.reLaunch).not.toHaveBeenCalled()
  mounted.unmount()
})

it('offers only direct customer-service appeal without cancellation or policy navigation on login', () => {
  const state = setup(), mounted = state.login()
  expect(text(mounted.root)).not.toContain('账号帮助')
  expect(text(mounted.root)).not.toContain('账号与安全')
  expect(text(mounted.root)).not.toContain('协议与政策')
  const help = findAll(mounted.root, node => node.type === 'button' && text(node).includes('联系平台申诉'))
  expect(help).toHaveLength(1)
  expect(help[0].props['open-type']).toBe('contact')
  expect(help[0].props.onTap).toBeUndefined()
  mounted.unmount()
})
it('recovers a pending cancellation before attempting session restoration or home navigation', async () => {
  const state = setup(), mounted = state.login()
  state.resumeCancellation.mockReturnValue(true)
  await mounted.exposed.value.show()
  expect(state.navigation.reLaunch).toHaveBeenCalledWith({ url: '/pages/user/cancellationResult' })
  expect(state.restoreSession).not.toHaveBeenCalled()
  expect(state.loadSchool).not.toHaveBeenCalled()
  mounted.unmount()
})
it('does not leave a permanent spinner when local cancellation recovery fails', async () => {
  const state = setup()
  state.credentials.token = 'valid'
  state.resumeCancellation.mockImplementation(() => { throw new Error('storage unavailable') })
  const mounted = state.login()
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('无法恢复注销查询')
  expect(text(mounted.root)).not.toContain('正在检查登录状态')
  mounted.unmount()
})


it('shows the assigned avatar, nickname input and explicit custom-avatar fallback on first registration', async () => {
  vi.stubGlobal('document', { activeElement: null })
  const state = setup({ ...pending, first_login: true, school_id: null, registration_profile: {
    default_avatar_url: '/api/v1/miniapp/default-avatar-assets/student-v1-07', nickname_required: true, upload_allowed: false,
  } })
  await state.form.begin()
  const mounted = state.onboarding()
  expect(findAll(mounted.root, node => node.type === 'image')[0].props.src).toBe('/api/v1/miniapp/default-avatar-assets/student-v1-07')
  const picker = findAll(mounted.root, node => node.props['open-type'] === 'chooseAvatar')[0]
  expect(picker).toBeDefined()
  ;(picker.props.onChooseavatar as (event: unknown) => void)({ detail: { avatarUrl: '/selected.png' } })
  await nextTick()
  expect(findAll(mounted.root, node => node.type === 'image')[0].props.src).toBe('/selected.png')
  expect(text(mounted.root)).toContain('使用系统头像')
  const nickname = findAll(mounted.root, node => node.type === 'input' && node.props.type === 'nickname')[0]
  ;(nickname.props.onBlur as (event: unknown) => void)({ detail: { value: '快速填写的昵称' } })
  expect(state.form.nickname.value).toBe('快速填写的昵称')
  expect(state.identity.onboarding).not.toHaveBeenCalled()
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '使用系统头像')[0])
  await nextTick()
  expect(findAll(mounted.root, node => node.type === 'image')[0].props.src).toBe('/api/v1/miniapp/default-avatar-assets/student-v1-07')
  mounted.unmount()
})
it('keeps default avatar and ordinary nickname input usable when native profile capabilities are unavailable', async () => {
  const state = setup({ ...pending, first_login: true, school_id: null })
  state.navigation.canIUse.mockReturnValue(false)
  await state.form.begin()
  const mounted = state.onboarding()
  expect(findAll(mounted.root, node => node.props['open-type'] === 'chooseAvatar')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.type === 'input' && node.props.type === 'text')).toHaveLength(1)
  expect(text(mounted.root)).toContain('升级后可在个人资料中更换头像')
  mounted.unmount()
})
