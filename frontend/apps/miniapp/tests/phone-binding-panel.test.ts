import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import * as phoneBinding from '../src/features/miniapp-users/phone-binding'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

function setup(props: Record<string, unknown> = { manage: true, manageLayout: 'row' }) {
  const unverified = { id: 'user', status: 'unverified', masked_phone: null, verified_at: null, revision: 0 }
  const verified = { ...unverified, status: 'verified', masked_phone: '138****0261', verified_at: '2026-12-05T00:00:00Z', revision: 1 }
  const api = {
    phoneBinding: vi.fn().mockResolvedValue(unverified),
    bindPhone: vi.fn().mockResolvedValue(verified),
    revokePhone: vi.fn().mockResolvedValue({ ...unverified, status: 'revoked', revision: 2 }),
  }
  const confirm = vi.fn().mockResolvedValue(true)
  const notify = vi.fn()
  let resetScope = () => {}
  vi.stubGlobal('uni', { showToast: notify })
  const screen = component(new URL('../src/features/miniapp-users/PhoneBindingPanel.vue', import.meta.url), {
    './api': { miniappUserApi: api }, './phone-binding': phoneBinding,
    '../school-context/context': { scopeKey: () => 'scope', onScopeChange: (callback: () => void) => { resetScope = callback; return vi.fn() } },
    '../operations/policy': { uuid: () => 'request-id' },
    '../../shared/use-page': { confirm, handlePageError: (cause: Error) => cause.message },
    '../../shared/AppIcon.vue': { default: defineComponent({ setup: () => () => h('view') }) },
  })
  return { mounted: mount(screen, props), api, confirm, verified, notify, resetScope: () => resetScope() }
}

it('renders a lazy row without a nested card or a false unverified state', async () => {
  const { mounted, api } = setup()
  expect(api.phoneBinding).not.toHaveBeenCalled()
  expect(text(mounted.root)).toContain('点击查看当前验证状态')
  expect(text(mounted.root)).not.toContain('未验证')
  expect(findAll(mounted.root, node => String(node.props.class).split(' ').includes('card'))).toHaveLength(0)
  tap(findAll(mounted.root, node => node.props['aria-label'] === '微信手机号验证')[0])
  await vi.waitFor(() => expect(text(mounted.root)).toContain('未验证 · 可查看现有验证说明'))
  expect(api.phoneBinding).toHaveBeenCalledOnce()
  expect(findAll(mounted.root, node => node.props['open-type'] === 'getPhoneNumber')).toHaveLength(1)
  const privacy = findAll(mounted.root, node => node.type === 'navigator')[0]
  expect(privacy.props.url).toBe('/pages/user/phonePrivacy')
  mounted.unmount()
})

it('keeps the default management card and the non-management ensure interface', async () => {
  const { mounted, api } = setup({ manage: true })
  expect(findAll(mounted.root, node => node.props.class === 'card lj-control-stack')).toHaveLength(1)
  expect(text(mounted.root)).toContain('微信手机号实名认证')
  expect(api.phoneBinding).not.toHaveBeenCalled()
  mounted.unmount()
  const screen = setup({})
  expect(text(screen.mounted.root)).toBe('')
  expect(await screen.mounted.exposed.value.ensure()).toBe(false)
  await nextTick()
  expect(text(screen.mounted.root)).toContain('发布前，验证一下手机号')
  screen.mounted.unmount()
})

it('shows read failures neutrally and retains the explicit retry and close controls', async () => {
  const { mounted, api } = setup()
  api.phoneBinding.mockRejectedValueOnce(new Error('读取失败'))
  await mounted.exposed.value.open(); await nextTick()
  expect(text(mounted.root)).toContain('验证状态暂不可用，点击重试')
  expect(text(mounted.root)).not.toContain('未验证 ·')
  expect(findAll(mounted.root, node => node.props['open-type'] === 'getPhoneNumber')[0].props.disabled).toBe(true)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '重新读取状态')[0])
  await vi.waitFor(() => expect(text(mounted.root)).toContain('未验证 ·'))
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '暂不验证 / 关闭')[0])
  await nextTick()
  expect(findAll(mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  expect(api.bindPhone).not.toHaveBeenCalled()
  mounted.unmount()
})

it('preserves native authorization, request metadata and the verified masked status', async () => {
  const { mounted, api } = setup()
  await mounted.exposed.value.open(); await nextTick()
  const native = findAll(mounted.root, node => node.props['open-type'] === 'getPhoneNumber')[0]
  expect(native.props.onTap).toBeUndefined()
  const authorize = native.props.onGetphonenumber as (event: { detail: { code?: string } }) => Promise<void>
  await authorize({ detail: {} }); await nextTick()
  expect(api.bindPhone).not.toHaveBeenCalled()
  await authorize({ detail: { code: 'wx-code' } }); await nextTick()
  expect(api.bindPhone).toHaveBeenCalledExactlyOnceWith({ code: 'wx-code', request_id: 'request-id', revision: 0, notice_version: 'linjian-phone-v1' })
  expect(text(mounted.root)).toContain('已验证 138****0261')
  expect(findAll(mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  mounted.unmount()
})

it('requires confirmation for revocation and resets the row on scope change', async () => {
  const { mounted, api, confirm, verified, resetScope } = setup()
  api.phoneBinding.mockResolvedValue(verified)
  await mounted.exposed.value.open(); await nextTick()
  const revoke = () => tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '撤回绑定并删除当前号码')[0])
  confirm.mockResolvedValueOnce(false)
  revoke()
  await vi.waitFor(() => expect(confirm).toHaveBeenCalledOnce())
  expect(api.revokePhone).not.toHaveBeenCalled()
  revoke()
  await vi.waitFor(() => expect(api.revokePhone).toHaveBeenCalledExactlyOnceWith(1))
  resetScope(); await nextTick()
  expect(text(mounted.root)).toContain('点击查看当前验证状态')
  expect(findAll(mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  mounted.unmount()
})

it('scopes full-width left alignment with component-safe class selectors', () => {
  const source = readFileSync(new URL('../src/features/miniapp-users/PhoneBindingPanel.vue', import.meta.url), 'utf8')
  expect(source).toMatch(/<style scoped>/)
  expect(source).toMatch(/\.phone-entry, \.phone-panel-row \.phone-action \{[^}]*width: 100%;[^}]*min-height: 44px;[^}]*text-align: left;/)
  expect(source).toMatch(/\.phone-panel-row > \.phone-panel-text/)
  expect(source).not.toMatch(/(?:^|[,{\s])(?:button|text)(?:[\s,{.#:]|$)/m)
  expect(source).not.toMatch(/:deep|!important/)
})
