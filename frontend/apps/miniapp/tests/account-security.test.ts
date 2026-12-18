import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

function setup() {
  const list = vi.fn().mockResolvedValue([])
  const navigate = vi.fn()
  const navigateTo = vi.fn()
  vi.stubGlobal('uni', { navigateTo })
  const blank = defineComponent({ setup: () => () => h('view') })
  const links = component(new URL('../src/features/legal-documents/LegalLinks.vue', import.meta.url), {
    '../../shared/MenuItem.vue': { default: blank },
    '../../shared/AppIcon.vue': { default: blank },
    '../../shared/icons': { documentIcon: () => 'application' },
    './api': { legalDocuments: { list }, legalTitles: { user_agreement: '用户协议', privacy_policy: '隐私政策' } },
    './directory-cache': { cachedLegalDirectory: () => undefined, readLegalDirectory: list },
  })
  const screen = component(new URL('../src/pages/user/features/identity/AccountSecurity.vue', import.meta.url), {
    '../../shared/use-page': { navigate },
    '../../shared/AppIcon.vue': { default: blank },
    '../legal-documents/LegalLinks.vue': { default: links },
  })
  return { mounted: mount(screen), list, navigate, navigateTo }
}

it('groups legal documents, support and cancellation without new settings or a duplicate page title', async () => {
  const { mounted, list, navigate } = setup()
  const content = text(mounted.root)
  expect(content).toContain('退出登录保留账号；永久注销不可恢复。')
  expect(content.indexOf('协议与政策')).toBeLessThan(content.indexOf('帮助与申诉'))
  expect(content.indexOf('帮助与申诉')).toBeLessThan(content.indexOf('危险操作'))
  expect(content).not.toContain('账号与安全')
  expect(content).not.toContain('保存')
  expect(list).not.toHaveBeenCalled()
  expect(navigate).not.toHaveBeenCalled()
  await mounted.exposed.value.show()
  await nextTick()
  expect(list).toHaveBeenCalledOnce()
  expect(text(mounted.root)).toContain('暂无可展示的协议与政策')
  expect(findAll(mounted.root, node => node.type === 'button')).toHaveLength(3)
  mounted.unmount()
})

it('keeps support as a full-row native contact button and cancellation as navigation only', () => {
  const { mounted, navigate, navigateTo, list } = setup()
  const buttons = findAll(mounted.root, node => node.type === 'button')
  expect(buttons).toHaveLength(2)
  expect(buttons[0].props['open-type']).toBe('contact')
  expect(buttons[0].props.class).toBe('security-action')
  expect(text(buttons[0])).toBe('联系平台申诉与个人信息申请')
  tap(buttons[0])
  expect(navigate).not.toHaveBeenCalled()
  expect(navigateTo).not.toHaveBeenCalled()
  expect(buttons[1].props.class).toContain('security-danger')
  expect(text(buttons[1])).toBe('注销账号先阅读注销后果并验证本人')
  tap(buttons[1])
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/pages/user/cancellation')
  expect(list).not.toHaveBeenCalled()
  expect(text(mounted.root)).toContain('此入口不会立即注销账号')
  mounted.unmount()
})

it('keeps other actions available during policy failures and forwards hide to discard late results', async () => {
  const { mounted, list, navigate } = setup()
  list.mockRejectedValueOnce(new Error('offline'))
  await mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toContain('协议与政策加载失败')
  expect(findAll(mounted.root, node => node.props['open-type'] === 'contact')).toHaveLength(1)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node).startsWith('注销账号'))[0])
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/pages/user/cancellation')
  let resolve!: (value: { id: string; kind: string }[]) => void
  list.mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  const pending = mounted.exposed.value.show()
  mounted.exposed.value.hide()
  resolve([{ id: 'user_agreement', kind: 'user_agreement' }])
  await pending
  await nextTick()
  expect(text(mounted.root)).not.toContain('用户协议')
  await mounted.exposed.value.show()
  await nextTick()
  expect(list).toHaveBeenCalledTimes(3)
  expect(text(mounted.root)).toContain('暂无可展示的协议与政策')
  mounted.unmount()
})

it('uses page-local full-width left-aligned controls without changing global button rules', () => {
  for (const path of ['../src/pages/user/features/identity/AccountSecurity.vue', '../src/features/legal-documents/LegalLinks.vue']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(source).toContain('width: 100%')
    expect(source).toContain('min-height: 44px')
    expect(source).toContain('text-align: left')
    expect(source).toContain('white-space: normal')
    expect(source).not.toContain(':deep(button)')
    expect(source).not.toContain('!important')
  }
  const source = readFileSync(new URL('../src/pages/user/features/identity/AccountSecurity.vue', import.meta.url), 'utf8')
  expect(source).not.toContain('lj-control-stack')
  expect(source).toContain('env(safe-area-inset-bottom)')
})
