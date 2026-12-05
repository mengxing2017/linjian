import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import * as contactState from '../src/features/operations/use-customer-contacts'
import * as dialogLayout from '../src/features/operations/contact-dialog-layout'
import { useHomeOverlay } from '../src/features/operations/use-home-overlay'
import type { Display } from '../src/features/operations/api'

const cleanup: (() => void)[] = []
afterEach(() => { cleanup.splice(0).forEach(dispose => dispose()); vi.unstubAllGlobals(); vi.useRealTimers() })
async function settle() { for (let turn = 0; turn < 8; turn++) await nextTick() }
function display(customer: Display['customer'] = { enabled: true, service: '/service', business: '/business' }): Display {
  return { id: 'current', server_time: new Date().toISOString(), qrcode: null, banners: [], shortcuts: [], categories: [], config_token: '', customer }
}
function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>(finish => { resolve = finish })
  return { promise, resolve }
}
function setup(options: { width?: number; font?: number; group?: boolean } = {}) {
  const load = vi.fn().mockResolvedValue(display())
  const imagePath = vi.fn().mockResolvedValue('/local')
  const releaseImages = vi.fn(), showToast = vi.fn()
  const previewImage = vi.fn((options: { success: () => void }) => options.success())
  let width = options.width ?? 375
  const resizeListeners = new Set<() => void>()
  const offWindowResize = vi.fn()
  vi.stubGlobal('uni', {
    getWindowInfo: () => ({ windowWidth: width, windowHeight: 720 }),
    getAppBaseInfo: () => ({ hostFontSizeSetting: options.font ?? 16 }),
    onWindowResize: (callback: () => void) => { resizeListeners.add(callback) },
    offWindowResize: offWindowResize.mockImplementation((callback: () => void) => resizeListeners.delete(callback)),
    showToast, previewImage,
  })
  let scope = 'school:1'
  const scopeListeners = new Set<() => void>()
  const context = { schoolContext: { id: 'school' }, scopeKey: () => scope, onScopeChange: (callback: () => void) => { scopeListeners.add(callback); return () => scopeListeners.delete(callback) } }
  const session = component(new URL('../src/features/operations/CustomerContactSession.vue', import.meta.url), {
    './api': { operationsApi: { display: load } }, './use-customer-contacts': contactState, './contact-dialog-layout': dialogLayout,
    '../media/files': { imagePath, releaseImages, invalidateImage: vi.fn() }, '../school-context/context': context,
    '../../shared/use-page': { handlePageError: String },
  })
  const actions = component(new URL('../src/features/operations/HomeContactActions.vue', import.meta.url), {
    './CustomerContactSession.vue': { default: session }, './use-customer-contacts': contactState,
    '../school-context/context': context, '../../shared/AppIcon.vue': { default: { template: '<view />' } },
  })
  const overlay = useHomeOverlay()
  const group = vi.fn()
  const mounted = mount(actions, { groupAvailable: options.group ?? true, overlay, onGroup: group })
  cleanup.push(mounted.unmount)
  const find = (name: string) => findAll(mounted.root, node => String(node.props.class).split(' ').includes(name))
  const entry = (name: string) => findAll(mounted.root, node => node.type === 'button' && node.props['aria-label'] === `查看${name}二维码`)[0]
  async function show(snapshot = display()) { await mounted.exposed.value.show({ state: 'ready', school: 'school' }, snapshot); await settle() }
  async function open(name = '平台客服') { tap(entry(name)); await settle() }
  function rendered() {
    const image = find('contact-image')[0]
    ;(image.props.onLoad as (event: unknown) => void)({ currentTarget: { dataset: { path: image.props['data-path'], generation: image.props['data-generation'] } } })
  }
  return { mounted, overlay, group, load, imagePath, releaseImages, showToast, previewImage, offWindowResize, show, open, rendered, find, entry,
    resize: async (next: number) => { width = next; resizeListeners.forEach(callback => callback()); await settle() },
    change: () => { scope = 'school:2'; scopeListeners.forEach(callback => callback()) },
  }
}

it('orders all three compact buttons and delegates only the school group without downloading contact images', async () => {
  const env = setup()
  await env.show()
  expect(env.find('home-contact').map(text)).toEqual(['校内互助群', '平台客服', '商务合作'])
  expect(env.find('home-contacts')[0].props.class).not.toContain('home-contacts--narrow')
  tap(env.entry('校内互助群'))
  expect(env.group).toHaveBeenCalledOnce()
  expect(env.load).not.toHaveBeenCalled()
  expect(env.imagePath).not.toHaveBeenCalled()
})

it.each([320, 375, 430])('adapts the layout at width %s and responds to window resizing', async width => {
  const env = setup({ width })
  await env.show()
  expect(env.find('home-contacts')[0].props.class.includes('home-contacts--narrow')).toBe(width < 360)
  await env.resize(width < 360 ? 430 : 320)
  expect(env.find('home-contacts')[0].props.class.includes('home-contacts--narrow')).toBe(width >= 360)
  expect(env.find('home-contact').map(text)).toContain('校内互助群')
})

it('uses the narrow layout for enlarged system fonts without truncating entry titles', async () => {
  const env = setup({ font: 20 })
  await env.show()
  expect(env.find('home-contacts')[0].props.class).toContain('home-contacts--narrow')
  expect(text(env.entry('校内互助群'))).toBe('校内互助群')
})

it('keeps a 32px visible pill inside a 44px target without shadows or empty status spacing', () => {
  const source = readFileSync(new URL('../src/features/operations/HomeContactActions.vue', import.meta.url), 'utf8')
  expect(source).toContain('min-height:44px')
  expect(source).toContain('min-height:32px')
  expect(source).toContain('padding:6px 0')
  expect(source).toContain('padding-bottom:6px')
  expect(source).not.toContain('box-shadow')
})

it('uses the same neutral pill styling for the school group and platform contacts', () => {
  const source = readFileSync(new URL('../src/features/operations/HomeContactActions.vue', import.meta.url), 'utf8')
  expect(source).not.toMatch(/\.home-contact--group\s+\.home-contact-pill/)
  expect(source).not.toContain('校内万人互助群')
  expect(source).toContain('hover-class="home-contact--pressed"')
  expect(source).toContain('<AppIcon name="school-group" :size="28" />')
  expect(source).not.toContain('<AppIcon name="join"')
})

it('reflows absent groups and disabled platform contacts and collapses the unavailable region', async () => {
  const env = setup({ group: false })
  await env.show()
  expect(env.find('home-contact').map(text)).toEqual(['平台客服', '商务合作'])
  expect(env.find('home-contacts')[0].props.class).toContain('home-contacts--pair')
  env.mounted.props.groupAvailable = true
  await env.show(display({ enabled: false }))
  expect(env.find('home-contact').map(text)).toEqual(['校内互助群'])
  expect(env.find('home-contacts')[0].props.class).toContain('home-contacts--single')
  env.mounted.props.groupAvailable = false
  await settle()
  expect(env.find('home-contact-region')).toHaveLength(0)
})

it('disables initial contact placeholders without blocking the known group and supports local retry', async () => {
  const env = setup()
  env.mounted.exposed.value.prepare(); await settle()
  expect(env.entry('平台客服').props.disabled).toBe(true)
  expect(env.entry('校内互助群').props.disabled).toBeUndefined()
  await env.mounted.exposed.value.show({ state: 'error', cause: new Error('offline') }); await settle()
  expect(env.find('home-contact').map(text)).toEqual(['校内互助群'])
  tap(env.find('home-contact-retry')[0]); await settle()
  expect(env.load).toHaveBeenCalledOnce()
  expect(env.find('home-contact')).toHaveLength(3)
})

it('keeps fallback identities and uses the correct contact image without exposing join', async () => {
  const env = setup()
  await env.show(display({ enabled: true, service: '/service', business: '/fallback', contact_sources: { service: 'dedicated', join: 'unavailable', business: 'fallback' } }))
  await env.open('商务合作')
  expect(env.imagePath).toHaveBeenCalledWith('school', '/fallback', expect.any(Object), undefined, 'interaction')
  expect(text(env.mounted.root)).toContain('当前使用平台统一联系方式，添加后请备注：商务合作')
  expect(text(env.mounted.root)).not.toContain('我要加盟')
  expect(env.overlay.state.value.kind).toBe('contact')
})

it('does not open an empty modal or hold the overlay lock for missing contact images', async () => {
  const env = setup()
  await env.show(display({ enabled: true }))
  await env.open('商务合作')
  expect(env.showToast).toHaveBeenCalledWith({ title: '商务合作暂未配置联系方式', icon: 'none' })
  expect(env.find('contact-dialog')).toHaveLength(0)
  expect(env.overlay.obscured.value).toBe(false)
})

it('blocks banner and group overlap during contact loading and preview, then drains a queued group once', async () => {
  const env = setup()
  await env.show()
  const download = deferred<string>()
  env.imagePath.mockReturnValueOnce(download.promise)
  tap(env.entry('平台客服')); tap(env.entry('平台客服')); await settle()
  expect(env.imagePath).toHaveBeenCalledOnce()
  expect(env.overlay.obscured.value).toBe(true)
  expect(env.overlay.openBanner('banner')).toBe(false)
  const opened = vi.fn()
  env.overlay.requestQr({ id: 'qr', valid: () => true, opened })
  expect(opened).not.toHaveBeenCalled()
  download.resolve('/local'); await settle()
  env.rendered(); await settle()
  let finishPreview!: () => void
  env.previewImage.mockImplementationOnce((options: { success: () => void }) => { finishPreview = options.success })
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '查看大图')[0]); await settle()
  expect(env.overlay.state.value.kind).toBe('contactPreview')
  expect(opened).not.toHaveBeenCalled()
  finishPreview(); await settle()
  expect(env.overlay.state.value.kind).toBe('contact')
  tap(env.find('contact-close')[0]); await settle()
  expect(env.overlay.state.value.kind).toBe('groupQr')
  expect(opened).toHaveBeenCalledOnce()
})

it.each(['hide', 'scope', 'unmount'])('drops a pending contact download after %s and releases the overlay', async action => {
  const env = setup()
  await env.show()
  const download = deferred<string>()
  env.imagePath.mockReturnValueOnce(download.promise)
  tap(env.entry('平台客服')); await settle()
  if (action === 'hide') env.mounted.exposed.value.hide()
  else if (action === 'scope') env.change()
  else env.mounted.unmount()
  download.resolve('/stale'); await settle()
  expect(env.find('contact-image')).toHaveLength(0)
  expect(env.overlay.obscured.value).toBe(false)
  expect(env.releaseImages).toHaveBeenCalled()
  if (action === 'unmount') expect(env.offWindowResize).toHaveBeenCalled()
})

it('refuses contact entry while an existing group or banner occupies the overlay', async () => {
  const env = setup()
  await env.show()
  env.overlay.openBanner('banner')
  await env.open()
  expect(env.imagePath).not.toHaveBeenCalled()
  env.overlay.closeBanner('banner'); await settle()
  env.overlay.requestQr({ id: 'group', valid: () => true, opened: vi.fn() })
  await env.open()
  expect(env.imagePath).not.toHaveBeenCalled()
})

it('ignores a late preview completion from an older contact session', async () => {
  const env = setup()
  await env.show(); await env.open(); env.rendered(); await settle()
  let finishPreview!: () => void
  env.previewImage.mockImplementationOnce((options: { success: () => void }) => { finishPreview = options.success })
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '查看大图')[0]); await settle()
  env.mounted.exposed.value.hide()
  await env.show(); await env.open('商务合作'); env.rendered(); await settle()
  env.overlay.previewContact()
  finishPreview(); await settle()
  expect(env.overlay.state.value.kind).toBe('contactPreview')
})

it('drops invalid queued QR requests instead of opening an expired group after closing contacts', async () => {
  const overlay = useHomeOverlay()
  let valid = true
  const opened = vi.fn()
  overlay.openContact()
  overlay.requestQr({ id: 'expired', valid: () => valid, opened })
  valid = false
  overlay.closeContact(); await settle()
  expect(opened).not.toHaveBeenCalled()
  expect(overlay.obscured.value).toBe(false)
})

it('holds the overlay across a stale-image retry and configuration revalidation', async () => {
  vi.useFakeTimers()
  const env = setup()
  await env.show()
  env.imagePath.mockRejectedValueOnce(new Error('offline'))
  await env.open()
  expect(env.find('contact-error')).toHaveLength(1)
  vi.setSystemTime(Date.now() + 16000)
  const configuration = deferred<Display>()
  env.load.mockReturnValueOnce(configuration.promise)
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '重试二维码')[0]); await settle()
  const opened = vi.fn()
  env.overlay.requestQr({ id: 'queued', valid: () => true, opened })
  expect(env.overlay.state.value.kind).toBe('contact')
  expect(opened).not.toHaveBeenCalled()
  configuration.resolve(display()); await settle()
  expect(env.find('contact-image')).toHaveLength(1)
  expect(opened).not.toHaveBeenCalled()
  tap(env.find('contact-close')[0]); await settle()
  expect(opened).toHaveBeenCalledOnce()
})
