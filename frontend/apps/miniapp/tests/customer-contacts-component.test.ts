import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { nextTick } from 'vue'
import { component, findAll, mount, tap, text, type TestNode } from './support/vue-component'
import * as contactState from '../src/features/operations/use-customer-contacts'
import * as dialogLayout from '../src/features/operations/contact-dialog-layout'

const cleanup: (() => void)[] = []
afterEach(() => { cleanup.splice(0).forEach(unmount => unmount()); vi.unstubAllGlobals() })
async function settle() { for (let turn = 0; turn < 6; turn++) await nextTick() }
function imageEvent(image: TestNode, failed = false) {
  ;(image.props[failed ? 'onError' : 'onLoad'] as (event: unknown) => void)({ currentTarget: { dataset: { path: image.props['data-path'], generation: image.props['data-generation'] } } })
}
function setup(options: { note?: string; business?: string | null; measure?: boolean } = {}) {
  const display = vi.fn().mockResolvedValue({ customer: {
    enabled: true, note: options.note ?? '请备注来意', service: '/same', join: '/same', business: options.business ?? null,
    contact_sources: { service: 'dedicated', join: 'fallback', business: options.business ? 'dedicated' : 'unavailable' },
  } })
  const imagePath = vi.fn().mockResolvedValue('/local-qr'), releaseImages = vi.fn(), invalidateImage = vi.fn()
  const callbacks: ((results: unknown[]) => void)[] = []
  const query = { in: vi.fn(), select: vi.fn(), boundingClientRect: vi.fn(), exec: vi.fn((callback: (results: unknown[]) => void) => callbacks.push(callback)) }
  for (const method of ['in', 'select', 'boundingClientRect'] as const) query[method].mockReturnValue(query)
  const windowInfo = { windowWidth: 375, windowHeight: 720 }
  const onWindowResize = vi.fn(), offWindowResize = vi.fn()
  const previewImage = vi.fn((options: { success: () => void }) => options.success())
  const showToast = vi.fn()
  vi.stubGlobal('uni', { showToast, previewImage, getWindowInfo: () => windowInfo, onWindowResize, offWindowResize, ...(options.measure ? { createSelectorQuery: () => query } : {}) })
  let scope = 'scope', scopeChanged = () => {}
  const MenuItem = component(new URL('../src/shared/MenuItem.vue', import.meta.url), { './AppIcon.vue': { default: { template: '<view />' } } })
  const session = component(new URL('../src/features/operations/CustomerContactSession.vue', import.meta.url), {
    './api': { operationsApi: { display } }, './use-customer-contacts': contactState, './contact-dialog-layout': dialogLayout,
    '../media/files': { imagePath, releaseImages, invalidateImage },
    '../school-context/context': { scopeKey: () => scope, onScopeChange: (callback: () => void) => { scopeChanged = callback; return vi.fn() } },
    '../../shared/use-page': { handlePageError: String, navigate: vi.fn() },
  })
  const screen = component(new URL('../src/features/operations/CustomerContacts.vue', import.meta.url), {
    '../../shared/MenuItem.vue': { default: MenuItem },
    './CustomerContactSession.vue': { default: session }, './use-customer-contacts': contactState,
    '../../shared/use-page': { navigate: vi.fn() },
  })
  const mounted = mount(screen)
  cleanup.push(mounted.unmount)
  const find = (className: string) => findAll(mounted.root, node => node.props.class === className)
  const button = (label: string) => findAll(mounted.root, node => node.type === 'button' && text(node) === label)[0]
  async function show() { await mounted.exposed.value.show({ state: 'ready', school: 'school' }); await settle() }
  async function open(label = '平台客服') {
    tap(findAll(mounted.root, node => node.type === 'button' && text(node).includes(label))[0])
    await settle()
  }
  return { mounted, find, button, show, open, imagePath, releaseImages, invalidateImage, previewImage, showToast, callbacks, query, windowInfo, onWindowResize, offWindowResize,
    changeScope: () => { scope = 'other'; scopeChanged() }, resize: () => onWindowResize.mock.calls[0][0]() }
}

it('uses class-only selectors for contact dialog actions', () => {
  const source = readFileSync(new URL('../src/features/operations/CustomerContactSession.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).not.toMatch(/(?:^|[,{\s])button(?:[\s.#:\[]|$)/m)
  expect(styles).toContain('.contact-dialog .contact-close')
  expect(styles).toContain('.contact-dialog .contact-action')
})

it('renders distinct modal identities even when two services download the same QR image', async () => {
  const state = setup()
  await state.show()
  expect(state.imagePath).not.toHaveBeenCalled()
  await state.open()
  expect(text(state.mounted.root)).toContain('平台客服专用联系方式')
  expect(state.find('contact-dialog')[0].type).toBe('view')
  expect(state.find('contact-body')[0].type).toBe('scroll-view')
  expect(state.button('查看大图')).toBeUndefined()
  const image = state.find('contact-image')[0]
  imageEvent(image); await settle()
  expect(state.button('查看大图')).toBeTruthy()
  imageEvent(image, true); await settle()
  expect(state.invalidateImage).toHaveBeenCalledWith('school', '/same')
  expect(text(state.mounted.root)).toContain('二维码显示失败')
  expect(state.find('contact-code')).toHaveLength(0)
  tap(state.button('重试二维码')); await settle()
  expect(state.imagePath).toHaveBeenCalledTimes(2)
  tap(state.find('contact-close')[0]); await settle()
  expect(state.find('contact-dialog')).toHaveLength(0)
  await state.open('我要加盟')
  expect(text(state.mounted.root)).toContain('校园合作与加盟咨询')
  expect(text(state.mounted.root)).toContain('添加后请备注：我要加盟')
  expect(text(state.mounted.root)).not.toContain('平台客服专用联系方式')
  state.mounted.exposed.value.hide(); await settle()
  expect(state.releaseImages).toHaveBeenCalled()
  expect(state.find('contact-image')).toHaveLength(0)
})

it.each(['平台客服', '我要加盟', '商务合作'])('keeps the title, close and action outside the scrolling body for %s', async title => {
  const state = setup({ business: '/business' })
  await state.show(); await state.open(title)
  const dialog = state.find('contact-dialog')[0]
  expect(dialog.props.role).toBe('dialog')
  expect(dialog.props['aria-modal']).toBe('true')
  expect(dialog.props['aria-label']).toBe(title)
  expect(text(state.find('contact-title')[0])).toBe(title)
  expect(state.find('contact-close')[0].props['aria-label']).toBe(`关闭${title}弹窗`)
  imageEvent(state.find('contact-image')[0]); await settle()
  const body = state.find('contact-body')[0]
  expect(findAll(body, node => node.type === 'button')).toHaveLength(0)
  expect(state.find('contact-close')[0].parent).toBe(state.find('contact-header')[0])
  expect(state.button('查看大图').parent).toBe(state.find('contact-footer')[0])
})

it.each(['', '  \n  '])('does not reserve a note node for %j', async note => {
  const state = setup({ note })
  await state.show(); await state.open()
  expect(state.find('contact-note')).toHaveLength(0)
  expect(state.find('contact-footer')).toHaveLength(0)
})

it('uses measured natural content height for a short dialog and bounds long notes', async () => {
  const state = setup({ measure: true, note: '第一行\n完整备注'.repeat(50) })
  await state.show(); await state.open()
  imageEvent(state.find('contact-image')[0]); await settle()
  const finish = () => state.callbacks[state.callbacks.length - 1]
  finish()([{ height: 600 }, { height: 52 }, { height: 69 }, { height: 280 }]); await settle()
  expect(state.find('contact-body')[0].props.style).toEqual({ height: '280px' })
  expect(state.find('contact-dialog')[0].props.style).toEqual({ maxHeight: '600px' })
  state.resize(); await settle()
  finish()([{ height: 600 }, { height: 52 }, { height: 69 }, { height: 2000 }]); await settle()
  expect(state.find('contact-body')[0].props.style).toEqual({ height: '479px' })
  expect(text(state.find('contact-note')[0])).toBe('第一行\n完整备注'.repeat(50))
  expect(state.find('contact-body')[0].props['scroll-y']).toBe('')
})

it('waits for image rendering, ignores old events for the same source and previews only the current image', async () => {
  const state = setup()
  await state.show(); await state.open()
  const stale = state.find('contact-image')[0]
  tap(stale)
  expect(state.previewImage).not.toHaveBeenCalled()
  imageEvent(stale); await settle()
  tap(state.button('查看大图'))
  expect(state.previewImage).toHaveBeenCalledOnce()
  await state.open('我要加盟')
  imageEvent(stale); await settle()
  expect(state.button('查看大图')).toBeUndefined()
  const current = state.find('contact-image')[0]
  expect(current.props.mode).toBe('aspectFit')
  imageEvent(current); await settle()
  tap(current)
  expect(state.previewImage).toHaveBeenCalledTimes(2)
})

it('keeps loading compact and closable, clears late downloads, and does not reserve an error square', async () => {
  const state = setup()
  let finish!: (path: string) => void
  state.imagePath.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve }))
  await state.show(); await state.open()
  expect(state.find('contact-loading')).toHaveLength(1)
  expect(state.find('contact-footer')).toHaveLength(0)
  tap(state.find('contact-close')[0]); await settle()
  finish('/stale'); await settle()
  expect(state.find('contact-dialog')).toHaveLength(0)
  state.imagePath.mockRejectedValueOnce(new Error('下载失败'))
  await state.open()
  expect(state.find('contact-code')).toHaveLength(0)
  expect(state.find('contact-error')).toHaveLength(1)
  expect(state.button('重试二维码')).toBeTruthy()
})

it('retains the unconfigured toast instead of mounting an empty dialog', async () => {
  const state = setup()
  await state.show(); await state.open('商务合作')
  expect(state.find('contact-dialog')).toHaveLength(0)
  expect(state.imagePath).not.toHaveBeenCalled()
  expect(state.showToast).toHaveBeenCalledWith({ title: '商务合作暂未配置联系方式', icon: 'none' })
})

it.each(['close', 'hide', 'scope', 'reopen', 'resize', 'unmount'])('ignores measurements from before %s', async action => {
  const state = setup({ measure: true })
  await state.show(); await state.open()
  const stale = state.callbacks[state.callbacks.length - 1]
  expect(stale).toBeTruthy()
  if (action === 'close') tap(state.find('contact-mask')[0])
  if (action === 'hide') state.mounted.exposed.value.hide()
  if (action === 'scope') state.changeScope()
  if (action === 'reopen') { tap(state.find('contact-close')[0]); await state.open() }
  if (action === 'resize') { state.windowInfo.windowHeight = 568; state.resize() }
  if (action === 'unmount') state.mounted.unmount()
  await settle()
  const previous = state.find('contact-body')[0]?.props.style
  stale([{ height: 600 }, { height: 52 }, null, { height: 1 }]); await settle()
  expect(state.find('contact-body')[0]?.props.style).toEqual(previous)
  if (['close', 'hide', 'scope', 'unmount'].includes(action)) expect(state.find('contact-dialog')).toHaveLength(0)
  if (action === 'unmount') expect(state.offWindowResize).toHaveBeenCalledWith(state.onWindowResize.mock.calls[0][0])
})

it.each([[130, 69], [200, 120]])('remeasures inline actions once at available=%s, footer=%s without a measurement loop', async (availableHeight, footerHeight) => {
  const state = setup({ measure: true })
  await state.show(); await state.open()
  imageEvent(state.find('contact-image')[0]); await settle()
  state.callbacks[state.callbacks.length - 1]([{ height: availableHeight }, { height: 52 }, { height: footerHeight }, { height: 300 }]); await settle()
  expect(state.find('contact-footer')).toHaveLength(0)
  expect(state.find('contact-inline-action')).toHaveLength(1)
  expect(state.find('contact-body')[0].props.style).toEqual({ height: `${availableHeight - 52}px` })
  const calls = state.callbacks.length
  state.callbacks[calls - 1]([{ height: availableHeight }, { height: 52 }, null, { height: 300 + footerHeight }]); await settle()
  expect(state.callbacks).toHaveLength(calls)
  expect(state.find('contact-close')).toHaveLength(1)
})

it('keeps safe initial dimensions when measurement or window APIs fail', async () => {
  const state = setup({ measure: true })
  Object.assign(uni, { getWindowInfo: () => { throw new Error('unavailable') }, createSelectorQuery: () => { throw new Error('unavailable') } })
  await state.show(); await state.open()
  expect(Number.parseFloat((state.find('contact-body')[0].props.style as { height: string }).height)).toBeGreaterThan(0)
  expect(state.find('contact-close')).toHaveLength(1)
  expect(state.button('查看大图')).toBeUndefined()
})
