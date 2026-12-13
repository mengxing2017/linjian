import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createPolicyPage, type PolicyAccess } from '../src/pages/user/features/legal-documents/policy-page'
import { component, mount, text } from './support/vue-component'
import type { LegalDocument } from '../src/features/legal-documents/api'
import { formatBusinessDateTime } from '../src/pages/user/features/shared/business-date'

const document: LegalDocument = { id: 'privacy_policy', kind: 'privacy_policy', revision: 1, content: '已发布隐私正文', updated_at: '2026-12-01T00:00:00Z' }
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
function setup() {
  const current = vi.fn().mockReturnValue(true)
  const authorize = vi.fn<() => Promise<PolicyAccess | undefined>>().mockResolvedValue({ expiresAt: Date.now() + 60_000, current })
  const read = vi.fn().mockResolvedValue(document)
  const login = vi.fn().mockResolvedValue(undefined)
  const page = createPolicyPage({ authorize, read, login })
  page.setKind('privacy_policy')
  return { page, authorize, read, login, current }
}

it('denies anonymous and invalid registration contexts before fetching a policy', async () => {
  const { page, authorize, read, login } = setup()
  authorize.mockResolvedValue(undefined)
  await page.show()
  expect(read).not.toHaveBeenCalled()
  expect(page.document.value).toBeUndefined()
  expect(login).toHaveBeenCalledOnce()
  page.dispose()
})

it('loads a policy only after access verification and clears it when leaving', async () => {
  const { page, authorize, read, login } = setup()
  await page.show()
  expect(authorize).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledWith('privacy_policy')
  expect(page.document.value?.content).toBe(document.content)
  expect(login).not.toHaveBeenCalled()
  page.hide()
  expect(page.document.value).toBeUndefined()
})

it('rejects a late policy response after account or registration context changes', async () => {
  const { page, read, current } = setup()
  let resolve!: (value: LegalDocument) => void
  read.mockReturnValue(new Promise(finish => { resolve = finish }))
  const showing = page.show()
  await nextTick()
  current.mockReturnValue(false)
  resolve(document)
  await showing
  expect(page.document.value).toBeUndefined()
  page.dispose()
})

it('invalidates rendered content immediately on logout and suppresses an older response', async () => {
  const { page, authorize, read } = setup()
  await page.show()
  expect(page.document.value).toBeDefined()
  let resolve!: (value: LegalDocument) => void
  read.mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  const stale = page.refresh()
  await nextTick()
  authorize.mockResolvedValue(undefined)
  const revoked = page.refresh()
  expect(page.document.value).toBeUndefined()
  resolve(document)
  await Promise.all([stale, revoked])
  expect(page.document.value).toBeUndefined()
  page.dispose()
})

it('removes the policy and rechecks access when the registration ticket expires', async () => {
  vi.useFakeTimers()
  const { page, authorize, login } = setup()
  await page.show()
  authorize.mockResolvedValue(undefined)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(page.document.value).toBeUndefined()
  expect(login).toHaveBeenCalledOnce()
  page.dispose()
})

it('does not fetch documents for an expired context or a fabricated document kind', async () => {
  const { page, authorize, read } = setup()
  authorize.mockResolvedValue({ expiresAt: Date.now() - 1, current: () => true })
  await page.show()
  expect(read).not.toHaveBeenCalled()
  page.setKind('unknown')
  await page.show()
  expect(read).not.toHaveBeenCalled()
  expect(page.error.value).toBe('该内容暂未提供')
  page.dispose()
})

function policyScreen(options: { loggedIn?: boolean; registration?: boolean; invalidTicket?: boolean } = {}) {
  const callbacks = { load: undefined as undefined | ((query: Record<string, string>) => void), show: undefined as undefined | (() => void), hide: undefined as undefined | (() => void), unload: undefined as undefined | (() => void) }
  const progress = ref(options.registration ? { ticket: 'private-ticket', expires_at: new Date(Date.now() + 60_000).toISOString() } : undefined)
  const onboarding = vi.fn().mockResolvedValue({ state: 'consent_required', first_login: true, expires_at: new Date(Date.now() + 60_000).toISOString() })
  if (options.invalidTicket) onboarding.mockRejectedValue({ status: 401 })
  const read = vi.fn().mockResolvedValue(document)
  const login = vi.fn().mockResolvedValue(undefined)
  const restore = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('uni', { setNavigationBarTitle: vi.fn(), navigateBack: vi.fn() })
  const screen = component(new URL('../src/pages/user/policy.vue', import.meta.url), {
    './features/shared/business-date': { formatBusinessDateTime },
    '@dcloudio/uni-app': {
      onLoad: (callback: typeof callbacks.load) => { callbacks.load = callback },
      onShow: (callback: typeof callbacks.show) => { callbacks.show = callback },
      onHide: (callback: typeof callbacks.hide) => { callbacks.hide = callback },
      onUnload: (callback: typeof callbacks.unload) => { callbacks.unload = callback },
    },
    '../../features/legal-documents/api': { legalDocuments: { read }, legalTitles: { privacy_policy: '隐私政策' } },
    '../../features/legal-documents/policy-page': { createPolicyPage },
    '../../app/credentials': { credentials: { revision: 1, token: options.loggedIn ? 'token' : '', bundle: { access_expires_at: new Date(Date.now() + 60_000).toISOString() }, subscribe: () => () => {} } },
    '../../app/auth-navigation': { redirectToLogin: login },
    '../../features/identity/session': { restoreSession: restore, session: { user: options.loggedIn ? { bound_school_id: 'school' } : undefined } },
    '../../features/identity/api': { identityApi: { onboarding } },
    '../../features/identity/onboarding-form': { form: { progress } },
  })
  const mounted = mount(screen)
  callbacks.load!({ kind: 'privacy_policy', from: 'register' })
  callbacks.show!()
  return { mounted, callbacks, read, login, restore, onboarding, progress }
}
async function settle() { for (let i = 0; i < 10; i++) await nextTick() }

it.each([{ loggedIn: true }, { registration: true }])('allows verified policy access with %j', async options => {
  const test = policyScreen(options)
  await settle()
  expect(text(test.mounted.root)).toContain(document.content)
  expect(text(test.mounted.root)).toContain('2026-12-01 08:00:00（北京时间）')
  expect(test.login).not.toHaveBeenCalled()
  if (options.registration) expect(test.onboarding).toHaveBeenCalledWith('status', { ticket: 'private-ticket' })
  else expect(test.restore).toHaveBeenCalledWith(true)
  test.callbacks.unload!()
  test.mounted.unmount()
})

it.each([{}, { registration: true, invalidTicket: true }])('rejects forged URL registration context and invalid tickets with %j', async options => {
  const test = policyScreen(options)
  await settle()
  expect(test.read).not.toHaveBeenCalled()
  expect(test.login).toHaveBeenCalledOnce()
  expect(text(test.mounted.root)).not.toContain(document.content)
  test.callbacks.unload!()
  test.mounted.unmount()
})

it('clears a policy immediately when registration is cancelled', async () => {
  const test = policyScreen({ registration: true })
  await settle()
  expect(text(test.mounted.root)).toContain(document.content)
  test.progress.value = undefined
  await settle()
  expect(text(test.mounted.root)).not.toContain(document.content)
  expect(test.login).toHaveBeenCalledOnce()
  test.callbacks.unload!()
  test.mounted.unmount()
})
