import { afterEach, expect, it, vi } from 'vitest'
import * as concurrency from '../src/shared/concurrency'
import * as policy from '../src/features/operations/policy'
import { component, findAll, mount, tap, text, type TestNode } from './support/vue-component'

const cleanup: (() => void)[] = []
afterEach(() => {
  cleanup.splice(0).forEach(unmount => unmount())
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup(qrcode: Record<string, unknown> | null = {}, banners: Record<string, unknown>[] = []) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-30T04:00:00Z'))
  const available = vi.fn(), display = vi.fn().mockResolvedValue({
    server_time: new Date().toISOString(), banners,
    qrcode: qrcode && { id: 'qr', title: '本校交流群', content: '扫码查看', active: true, image_url: '/qr-image', starts_at: null, ends_at: null, popup_strategy: 'daily', popup_interval_days: 1, ...qrcode },
  })
  const imagePath = vi.fn().mockResolvedValue('/local-qr')
  const releaseImages = vi.fn(), setStorageSync = vi.fn(), showToast = vi.fn(), previewImage = vi.fn()
  const getStorageSync = vi.fn().mockReturnValue(Date.now())
  vi.stubGlobal('uni', { getStorageSync, setStorageSync, showToast, previewImage })
  let scope = 'scope', changeScope = () => {}
  const session = { user: { id: 'user' } }
  const operations = component(new URL('../src/features/operations/HomeOperations.vue', import.meta.url), {
    './api': { operationsApi: { display, event: vi.fn().mockResolvedValue(undefined) } },
    './policy': policy,
    '../media/files': { imagePath, releaseImages, invalidateImage: vi.fn() },
    '../../shared/concurrency': concurrency,
    './banner-actions': { executeBannerAction: vi.fn() },
    '../school-context/context': { schoolContext: { id: 'school' }, scopeKey: () => scope, onScopeChange: (callback: () => void) => { changeScope = callback; return vi.fn() } },
    '../identity/session': { session },
  })
  const mounted = mount(operations, { onQrcodeAvailable: available })
  cleanup.push(mounted.unmount)
  const change = () => { scope += ':next'; session.user = { id: 'next-user' }; changeScope() }
  return { mounted, available, display, imagePath, releaseImages, getStorageSync, setStorageSync, showToast, previewImage, change }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}
async function settle() { await vi.advanceTimersByTimeAsync(0) }
function imageEvent(image: TestNode, type: 'onLoad' | 'onError') {
  const handler = image.props[type] as (event: unknown) => void
  handler({ currentTarget: { dataset: { generation: image.props['data-generation'], resource: image.props['data-resource'], attempt: image.props['data-attempt'] } } })
}
function qrImage(root: TestNode) { return findAll(root, target => target.type === 'image' && target.props['data-resource'] === 'qr')[0] }

it('announces availability without rendering a standalone button and opens the existing dialog manually', async () => {
  const env = setup()
  expect(env.available).toHaveBeenLastCalledWith(false)
  await env.mounted.exposed.value.show(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
  expect(findAll(env.mounted.root, target => target.type === 'button')).toHaveLength(0)
  env.mounted.exposed.value.manual(); await settle()
  expect(text(env.mounted.root)).toContain('本校交流群')
  expect(text(env.mounted.root)).toContain('二维码加载中')
  const image = qrImage(env.mounted.root)
  imageEvent(image, 'onLoad')
  await settle()
  expect(text(env.mounted.root)).not.toContain('二维码加载中')
  expect(env.setStorageSync).toHaveBeenCalledWith(policy.popupKey('user', 'school', 'qr'), Date.now())
  tap(image)
  expect(env.previewImage).toHaveBeenCalledWith({ urls: ['/local-qr'] })
  expect(env.display).toHaveBeenCalledOnce()
  expect(env.imagePath).toHaveBeenCalledOnce()
  env.mounted.exposed.value.hide(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(false)
  expect(qrImage(env.mounted.root)).toBeUndefined()
})

it('does not download a group QR until it is due to pop up or the user opens it', async () => {
  const env = setup()
  await env.mounted.exposed.value.show(); await settle()
  expect(env.imagePath).not.toHaveBeenCalled()
  env.mounted.exposed.value.manual(); await settle()
  expect(env.imagePath).toHaveBeenCalledWith('school', '/qr-image', expect.any(Object), undefined, 'interaction')
})

it('publishes a ready banner without waiting for the slowest banner', async () => {
  const env = setup(null, [
    { id: 'fast', active: true, image_url: '/fast' },
    { id: 'slow', active: true, image_url: '/slow' },
  ])
  const slow = deferred<string>()
  env.imagePath.mockImplementation(async (_school, source) => source === '/slow' ? slow.promise : '/fast-local')
  const showing = env.mounted.exposed.value.show(); await settle()
  expect(findAll(env.mounted.root, node => node.type === 'image').map(node => node.props.src)).toEqual(['/fast-local'])
  slow.resolve('/slow-local'); await showing; await settle()
  expect(findAll(env.mounted.root, node => node.type === 'image')).toHaveLength(2)
})

it('opens a loading dialog during a slow download, deduplicates it, and does not reopen after manual dismissal', async () => {
  const env = setup({ popup_strategy: 'always' }), download = deferred<string>()
  env.imagePath.mockReturnValueOnce(download.promise)
  const showing = env.mounted.exposed.value.show()
  await settle()
  env.mounted.exposed.value.manual(); env.mounted.exposed.value.manual(); await settle()
  expect(text(env.mounted.root)).toContain('二维码加载中')
  expect(env.showToast).not.toHaveBeenCalled()
  tap(findAll(env.mounted.root, target => target.type === 'button' && text(target) === '关闭')[0])
  download.resolve('/ready'); await showing; await settle()
  expect(qrImage(env.mounted.root)).toBeUndefined()
  expect(env.imagePath).toHaveBeenCalledOnce()
})

it('allows manual access without waiting for a slow banner or duplicating the QR download', async () => {
  const env = setup({}, [{ id: 'banner', active: true, image_url: '/banner' }]), banner = deferred<string>()
  env.imagePath.mockReturnValueOnce(banner.promise)
  const showing = env.mounted.exposed.value.show(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
  env.mounted.exposed.value.manual(); await settle()
  expect(qrImage(env.mounted.root)).toBeDefined()
  banner.resolve('/banner-local'); await showing; await settle()
  expect(env.display).toHaveBeenCalledOnce()
  expect(env.imagePath).toHaveBeenCalledTimes(2)
})

it('keeps configured availability on download failure and supports retry and native image failure', async () => {
  const env = setup()
  env.imagePath.mockRejectedValueOnce(new Error('network'))
  await env.mounted.exposed.value.show()
  env.mounted.exposed.value.manual(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
  expect(text(env.mounted.root)).toContain('二维码加载失败')
  expect(text(env.mounted.root)).not.toContain('展示配置加载失败')
  expect(env.showToast).not.toHaveBeenCalled()
  const retry = () => tap(findAll(env.mounted.root, target => target.type === 'button' && text(target) === '重试二维码')[0])
  retry(); await settle()
  const failedImage = qrImage(env.mounted.root)
  imageEvent(failedImage, 'onError'); await settle()
  expect(text(env.mounted.root)).toContain('二维码加载失败')
  expect(env.setStorageSync).not.toHaveBeenCalled()
  retry(); await settle()
  imageEvent(failedImage, 'onError'); await settle()
  expect(qrImage(env.mounted.root)).toBeDefined()
  expect(env.imagePath).toHaveBeenCalledTimes(3)
})

it.each([null, { active: false }, { ends_at: '2026-11-29T00:00:00Z' }, { starts_at: '2026-12-01T00:00:00Z' }])('hides absent or inactive configurations: %j', async config => {
  const env = setup(config)
  await env.mounted.exposed.value.show(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(false)
  expect(env.imagePath).not.toHaveBeenCalled()
})

it('keeps the group open when only a banner expires, and removes it when the QR expires', async () => {
  const env = setup({ ends_at: new Date(Date.now() + 5000).toISOString() })
  env.display.mockImplementationOnce(async () => ({
    server_time: new Date().toISOString(),
    banners: [{ id: 'banner', active: true, ends_at: new Date(Date.now() + 1000).toISOString() }],
    qrcode: { id: 'qr', title: '本校群', active: true, image_url: '/qr', ends_at: new Date(Date.now() + 5000).toISOString(), popup_strategy: 'always' },
  }))
  await env.mounted.exposed.value.show(); await settle()
  await vi.advanceTimersByTimeAsync(1100)
  expect(qrImage(env.mounted.root)).toBeDefined()
  await vi.advanceTimersByTimeAsync(4000)
  expect(env.available).toHaveBeenLastCalledWith(false)
  expect(qrImage(env.mounted.root)).toBeUndefined()
})

it('ignores a download that completes after the QR expires', async () => {
  const env = setup({ ends_at: '2026-11-30T04:00:01Z', popup_strategy: 'always' }), download = deferred<string>()
  env.imagePath.mockReturnValueOnce(download.promise)
  const showing = env.mounted.exposed.value.show(); await settle()
  env.mounted.exposed.value.manual(); await settle()
  await vi.advanceTimersByTimeAsync(1100)
  download.resolve('/expired'); await showing; await settle()
  expect(env.available).toHaveBeenLastCalledWith(false)
  expect(qrImage(env.mounted.root)).toBeUndefined()
  expect(env.setStorageSync).not.toHaveBeenCalled()
})

it('drops late downloads and old native callbacks after an account/school scope change', async () => {
  const env = setup({ popup_strategy: 'always' })
  await env.mounted.exposed.value.show(); await settle()
  const oldImage = qrImage(env.mounted.root)
  env.change()
  const download = deferred<string>()
  env.imagePath.mockReturnValueOnce(download.promise)
  const showing = env.mounted.exposed.value.show(); await settle()
  imageEvent(oldImage, 'onLoad'); imageEvent(oldImage, 'onError')
  expect(env.setStorageSync).not.toHaveBeenCalled()
  env.change()
  download.resolve('/old-school'); await showing; await settle()
  expect(env.available).toHaveBeenLastCalledWith(false)
  expect(qrImage(env.mounted.root)).toBeUndefined()
  expect(env.releaseImages).toHaveBeenCalled()
})

it('clears availability on a failed configuration refresh and allows retry', async () => {
  const env = setup()
  await env.mounted.exposed.value.show()
  env.display.mockRejectedValueOnce(new Error('offline'))
  await env.mounted.exposed.value.refresh(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(false)
  expect(text(env.mounted.root)).toContain('展示配置加载失败，点击重试')
  tap(findAll(env.mounted.root, target => target.type === 'view' && target.props.class === 'muted')[0])
  await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
})

it.each(['daily', 'interval', 'always'])('preserves the %s automatic popup policy', async strategy => {
  const env = setup({ popup_strategy: strategy })
  await env.mounted.exposed.value.show(); await settle()
  expect(!!qrImage(env.mounted.root)).toBe(strategy === 'always')
  env.mounted.exposed.value.hide()
  env.getStorageSync.mockReturnValue(0)
  await env.mounted.exposed.value.show(); await settle()
  expect(qrImage(env.mounted.root)).toBeDefined()
})
