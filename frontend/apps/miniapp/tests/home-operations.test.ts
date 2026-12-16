import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineComponent, h } from 'vue'
import * as concurrency from '../src/shared/concurrency'
import { useHomeDisplay } from '../src/features/operations/use-home-display'
import { useHomeOverlay } from '../src/features/operations/use-home-overlay'
import * as policy from '../src/features/operations/policy'
import * as homePopupPolicy from '../src/features/operations/home-popup-policy'
import { MAX_HOME_BANNERS, HOME_BANNER_RATIO, HOME_BANNER_INTERVAL, HOME_BANNER_DURATION } from '../src/features/operations/api'
import type { HomePopupCandidate } from '../src/features/operations/api'
import { component, findAll, mount, tap, text, type TestNode } from './support/vue-component'

const cleanup: (() => void)[] = []
afterEach(() => {
  cleanup.splice(0).forEach(unmount => unmount())
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('enables native mode for home shortcut impression observers', () => {
  const source = readFileSync(new URL('../src/features/operations/HomeShortcuts.vue', import.meta.url), 'utf8')
  expect(source).toContain('createObserver(instance.proxy, { nativeMode: true })')
})

function setup(qrcode: Record<string, unknown> | null = {}, banners: Record<string, unknown>[] = [], entries: Record<string, unknown>[] = [], home_popups?: HomePopupCandidate[]) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-30T04:00:00Z'))
  const available = vi.fn(), display = vi.fn().mockResolvedValue({
    server_time: new Date().toISOString(), banners, home_popups, customer: { enabled: true, service: '/service', business: '/business' },
    home_entries: { id: 'school', revision: 1, carousel: { autoplay: true, interval_seconds: 5 }, items: entries },
    qrcode: qrcode && { id: 'qr', title: '本校交流群', content: '扫码查看', active: true, image_url: '/qr-image', starts_at: null, ends_at: null, popup_strategy: 'daily', popup_interval_days: 1, ...qrcode },
  })
  const imagePath = vi.fn().mockResolvedValue('/local-qr')
  const releaseImages = vi.fn(), setStorageSync = vi.fn(), showToast = vi.fn(), previewImage = vi.fn()
  const getStorageSync = vi.fn().mockReturnValue(Date.now())
  const event = vi.fn().mockResolvedValue(undefined), executeBannerAction = vi.fn().mockResolvedValue(undefined)
  const homePopupEvent = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('uni', { getStorageSync, setStorageSync, showToast, previewImage })
  let scope = 'scope'
  const scopeListeners = new Set<() => void>()
  const session = { user: { id: 'user' } }
  const context = { schoolContext: { id: 'school' }, scopeKey: () => scope, onScopeChange: (callback: () => void) => { scopeListeners.add(callback); return () => scopeListeners.delete(callback) } }
  const resolveHomeEntry = vi.fn(async (_school: string, id: string, _revision: number) => ({ id, action: { kind: 'mini_program', target_title: '校友小程序', short_link: 'mp://FixtureToken' } }))
  const executeMiniProgram = vi.fn((_link, done) => done('api_success'))
  const api = { MAX_HOME_BANNERS, HOME_BANNER_RATIO, HOME_BANNER_INTERVAL, HOME_BANNER_DURATION, operationsApi: { display, event, homePopupEvent, resolveHomeEntry } }
  const media = { imagePath, releaseImages, invalidateImage: vi.fn() }
  const imagePreview = component(new URL('../src/features/operations/ImagePreview.vue', import.meta.url))
  const bannerPreview = component(new URL('../src/features/operations/BannerPreview.vue', import.meta.url), { './ImagePreview.vue': { default: imagePreview } })
  const groupPreview = component(new URL('../src/features/operations/GroupQrPreview.vue', import.meta.url), { './ImagePreview.vue': { default: imagePreview } })
  const common = { './api': api, './policy': policy, '../media/files': media, '../school-context/context': context, '../identity/session': { session } }
  const homeEntries = component(new URL('../src/features/operations/HomeEntries.vue', import.meta.url), {
    ...common, './ImagePreview.vue': { default: imagePreview }, './banner-actions': { executeBannerAction },
    './service-actions': { executeMiniProgram },
    './ServiceIcon.vue': { default: defineComponent({ render: () => h('image') }) },
  })
  const bannersComponent = component(new URL('../src/features/operations/HomeBannerCarousel.vue', import.meta.url), {
    ...common, '../../shared/concurrency': concurrency, './banner-actions': { executeBannerAction }, '../identity/return-target': { validPostTarget: (school: string, id: string) => school === 'school' && /^[0-9a-f-]{36}$/.test(id) }, './BannerPreview.vue': { default: bannerPreview },
  })
  const qrComponent = component(new URL('../src/features/operations/SchoolGroupQr.vue', import.meta.url), {
    ...common, './GroupQrPreview.vue': { default: groupPreview },
  })
  let qr: { manual: () => void } | undefined
  const observedQr = defineComponent({ setup: (_, { attrs }) => () => h(qrComponent, { ...attrs, onAvailable: available, ref: (exposed: unknown) => { qr = exposed as typeof qr } }) })
  const popupComponent = component(new URL('../src/features/operations/HomePopups.vue', import.meta.url), {
    ...common, './home-popup-policy': homePopupPolicy, './banner-actions': { executeBannerAction },
    './ImagePreview.vue': { default: imagePreview }, './HomeContactActions.vue': { default: defineComponent({ setup(_, { expose }) {
      expose({ show: vi.fn(), hide: vi.fn() })
      return () => null
    } }) },
  })
  const operations = component(new URL('../src/features/operations/HomeOperations.vue', import.meta.url), {
    ...common, './use-home-display': { useHomeDisplay }, './use-home-overlay': { useHomeOverlay },
    './HomeBannerCarousel.vue': { default: bannersComponent }, './SchoolGroupQr.vue': { default: observedQr },
    './HomePopups.vue': { default: popupComponent },
    '../../app/home-foreground': { homeForeground: { backgroundCount: 0 } },
    './HomeEntries.vue': { default: homeEntries },
    './HomeShortcuts.vue': { default: defineComponent({ setup(_, { expose }) {
      expose({ show: vi.fn(), hide: vi.fn(), refresh: vi.fn() })
      return () => null
    } }) },
  })
  const mounted = mount(operations)
  cleanup.push(mounted.unmount)
  const change = () => { scope += ':next'; session.user = { id: 'next-user' }; scopeListeners.forEach(callback => callback()) }
  return { mounted, available, display, imagePath, releaseImages, getStorageSync, setStorageSync, showToast, previewImage, change, event, homePopupEvent, executeBannerAction, resolveHomeEntry, executeMiniProgram, manualQr: () => qr?.manual() }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}
async function settle() { await vi.advanceTimersByTimeAsync(0) }

it('loads and previews the published popup QR without leaving permanent homepage entries', async () => {
  const id = '50000000-0000-0000-0000-000000000001'
  const image_url = `/api/v1/schools/school/home-popup-images/${id}?revision=2`
  const popup: HomePopupCandidate = {
    id, school_id: 'school', image_url, style: 'qrcode', title: '迎新活动', content: '扫码加入',
    publication: 2, reminder: 1, priority: 0, sort_order: 0, starts_at: null, ends_at: null,
    strategy: 'daily', interval_days: 1, alt: '', action_label: '', action: { kind: 'none' }, action_available: true,
  }
  const env = setup(null, [], [], [popup])
  env.getStorageSync.mockReturnValue(0)
  await env.mounted.exposed.value.show(); await settle()
  expect(text(env.mounted.root)).toContain(popup.title)
  expect(env.imagePath).toHaveBeenCalledWith('school', image_url, expect.any(Object), undefined, 'visible')
  const image = findAll(env.mounted.root, node => node.type === 'image' && node.props.src === '/local-qr')[0]
  expect(image.props['show-menu-by-longpress']).toBe(true)
  expect(env.homePopupEvent).not.toHaveBeenCalled()
  ;(image.props.onLoad as (event: unknown) => void)({ currentTarget: { dataset: { turn: image.props['data-turn'] } } })
  expect(env.homePopupEvent).toHaveBeenCalledWith('school', expect.objectContaining({ resource_id: id, publication: 2, entry: 'auto', event_type: 'view' }))
  tap(image); await settle()
  expect(text(env.mounted.root)).toContain('返回弹窗')
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '返回弹窗')[0]); await settle()
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '关闭')[0]); await settle()
  expect(text(env.mounted.root)).not.toMatch(/校园公告|校内互助群|迎新活动/)
})
function imageEvent(image: TestNode, type: 'onLoad' | 'onError') {
  const handler = image.props[type] as (event: unknown) => void
  handler({ currentTarget: { dataset: { generation: image.props['data-generation'], resource: image.props['data-resource'], attempt: image.props['data-attempt'] } } })
}
function qrImage(root: TestNode) { return findAll(root, target => target.type === 'image' && target.props['data-resource'] === 'qr')[0] }

it('uses component-safe class selectors in shortcut component styles', () => {
  const source = readFileSync(new URL('../src/features/operations/HomeEntries.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).toContain('.entry-close{margin:0}')
  expect(styles).not.toMatch(/(?:^|[,{\s])(?:button|text|view|image|navigator|swiper|swiper-item|scroll-view)(?:$|[\s.#:\[])/m)
})

it('renders four shortcuts across two swipeable pages and supports exactly the configured actions', async () => {
  const entry = (id: string, action: object) => ({ id, title: id, icon_key: 'star', promoted: false, ends_at: null, action })
  const internal = { kind: 'internal_page', page: 'post', object_id: '50000000-0000-0000-0000-000000000001' }
  const env = setup(null, [], [entry('校内页面', internal), entry('活动图片', { kind: 'image', image_url: '/uploaded-event', description: '海报' }), entry('合作小程序', { kind: 'mini_program', target_title: '校友小程序' }), entry('末页链接', internal)])
  await env.mounted.exposed.value.show(); await settle()
  const root = env.mounted.root
  const carousel = findAll(root, node => node.type === 'swiper')[0]
  const button = (title: string) => findAll(root, node => node.type === 'button' && text(node) === title)[0]
  const dispatch = (name: string, payload: object) => (carousel.props[name] as (value: object) => void)(payload)
  const touch = (clientX: number) => ({ touches: [{ clientX, clientY: 5 }] })
  expect(findAll(carousel, node => node.type === 'swiper-item').map(page => findAll(page, node => node.type === 'button').length)).toEqual([3, 1])
  expect(carousel.props.autoplay).toBe(true)
  expect(findAll(root, node => node.props['aria-label'] === '第 1 页')[0].props['aria-pressed']).toBe(true)
  dispatch('onTouchstart', touch(100)); await settle()
  expect(carousel.props.autoplay).toBe(false)
  dispatch('onTouchmove', touch(40)); dispatch('onTouchend', {}); dispatch('onChange', { detail: { current: 1, source: 'touch' } })
  tap(button('末页链接')); await settle()
  expect(findAll(root, node => node.props['aria-label'] === '第 2 页')[0].props['aria-pressed']).toBe(true)
  expect(env.executeBannerAction).not.toHaveBeenCalled()
  dispatch('onTouchstart', touch(40)); dispatch('onTouchend', {}); tap(button('末页链接')); await settle()
  expect(env.executeBannerAction).toHaveBeenCalledWith(internal, 'school')
  dispatch('onChange', { detail: { current: 0, source: 'touch' } }); await settle()
  dispatch('onTouchstart', touch(40)); dispatch('onTouchend', {}); tap(button('活动图片')); await settle()
  expect(env.imagePath).toHaveBeenCalledWith('school', '/uploaded-event', expect.any(Object), undefined, 'interaction')
  expect(text(root)).toContain('海报')
  tap(button('关闭')); await settle()
  tap(button('合作小程序')); await settle()
  expect(env.resolveHomeEntry).toHaveBeenCalledWith('school', '合作小程序', 1)
  expect(env.executeMiniProgram).not.toHaveBeenCalled()
  tap(button('确认打开'))
  expect(env.executeMiniProgram).toHaveBeenCalledExactlyOnceWith('mp://FixtureToken', expect.any(Function))
})

it('never opens a shortcut while loading, after expiry, or after switching schools', async () => {
  const target = { id: 'external', title: '外部入口', icon_key: 'star', ends_at: null, action: { kind: 'mini_program', target_title: '外部入口' } }
  const env = setup(null, [], [target])
  const response = { id: target.id, action: { kind: 'mini_program', target_title: target.title, short_link: 'mp://FixtureToken' } }
  const pending = deferred<typeof response>()
  env.resolveHomeEntry.mockImplementationOnce(() => pending.promise)
  await env.mounted.exposed.value.show(); await settle()
  const button = (title: string) => findAll(env.mounted.root, node => node.type === 'button' && text(node) === title)[0]
  tap(button(target.title)); await settle()
  expect(button('确认打开').props.disabled).toBe(true)
  tap(button('确认打开'))
  expect(env.executeMiniProgram).not.toHaveBeenCalled()
  pending.resolve(response); await settle()
  expect(button('确认打开').props.disabled).toBe(false)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(button('确认打开').props.disabled).toBe(true)
  expect(text(env.mounted.root)).toContain('跳转准备已过期')
  const late = deferred<typeof response>()
  env.resolveHomeEntry.mockImplementationOnce(() => late.promise)
  tap(button('重试'))
  env.change(); late.resolve(response); await settle()
  expect(button('确认打开')).toBeUndefined()
  expect(env.executeMiniProgram).not.toHaveBeenCalled()
})

it('lets the user retry a shortcut image and enlarge it', async () => {
  const env = setup(null, [], [{ id: 'image', title: '活动图片', icon_key: 'star', ends_at: null, action: { kind: 'image', image_url: '/event', description: '海报' } }])
  env.imagePath.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('/local-event')
  await env.mounted.exposed.value.show(); await settle()
  const button = (title: string) => findAll(env.mounted.root, node => node.type === 'button' && text(node) === title)[0]
  tap(button('活动图片')); await settle()
  expect(text(env.mounted.root)).toContain('图片加载失败')
  tap(button('重试')); await settle()
  const image = findAll(env.mounted.root, node => node.type === 'image' && node.props.src === '/local-event')[0]
  tap(image); await settle()
  expect(text(env.mounted.root)).toContain('双指缩放')
  env.change(); await settle()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  expect(env.releaseImages).toHaveBeenCalledWith(expect.any(Object))
})

it('does not render legacy contact entries when no shortcuts are published', async () => {
  const env = setup()
  expect(env.available).toHaveBeenLastCalledWith(false)
  await env.mounted.exposed.value.show(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
  expect(findAll(env.mounted.root, target => target.type === 'button')).toHaveLength(0)
  env.manualQr(); await settle()
  expect(text(env.mounted.root)).toContain('本校交流群')
  expect(text(env.mounted.root)).toContain('二维码加载中')
  const image = qrImage(env.mounted.root)
  imageEvent(image, 'onLoad')
  await settle()
  expect(text(env.mounted.root)).not.toContain('二维码加载中')
  expect(env.setStorageSync).toHaveBeenCalledWith(policy.popupKey('user', 'school', 'qr'), Date.now())
  tap(image)
  await settle()
  expect(env.previewImage).not.toHaveBeenCalled()
  expect(findAll(env.mounted.root, node => String(node.props.class).includes('group-qr-preview'))).toHaveLength(1)
  expect(qrImage(env.mounted.root)).toBeUndefined()
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '返回二维码')[0]); await settle()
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
  env.manualQr(); await settle()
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
  env.manualQr(); env.manualQr(); await settle()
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
  env.manualQr(); await settle()
  expect(qrImage(env.mounted.root)).toBeDefined()
  banner.resolve('/banner-local'); await showing; await settle()
  expect(env.display).toHaveBeenCalledOnce()
  expect(env.imagePath).toHaveBeenCalledTimes(2)
})

it('keeps configured availability on download failure and supports retry and native image failure', async () => {
  const env = setup()
  env.imagePath.mockRejectedValueOnce(new Error('network'))
  await env.mounted.exposed.value.show()
  env.manualQr(); await settle()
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
    banners: [{ id: 'banner', active: true, ends_at: '2026-11-30T04:00:01Z' }],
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
  env.manualQr(); await settle()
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

it('keeps valid availability on a failed configuration refresh and allows retry', async () => {
  const env = setup()
  await env.mounted.exposed.value.show()
  env.display.mockRejectedValueOnce(new Error('offline'))
  await env.mounted.exposed.value.refresh(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
  expect(text(env.mounted.root)).toContain('展示配置加载失败，点击重试')
  tap(findAll(env.mounted.root, target => target.type === 'view' && target.props.class === 'muted')[0])
  await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
})

it.each(['daily', 'interval', 'always'])('preserves the %s automatic popup policy', async strategy => {
  const env = setup({ popup_strategy: strategy })
  await env.mounted.exposed.value.show(); await settle()
  expect(!!qrImage(env.mounted.root)).toBe(strategy === 'always')
  env.mounted.exposed.value.hide(); await settle()
  env.getStorageSync.mockReturnValue(0)
  await env.mounted.exposed.value.show(); await settle()
  expect(qrImage(env.mounted.root)).toBeDefined()
})

function banner(id: string, extra: Record<string, unknown> = {}) { return { id, title: `广告${id}`, active: true, image_url: `/${id}`, action: { kind: 'none' }, ...extra } }
function swiper(root: TestNode) { return findAll(root, node => node.type === 'swiper')[0] }
function bannerImage(root: TestNode, source = '/local-qr') { return findAll(root, node => node.type === 'image' && node.props.src === source)[0] }

it('caps banners at nine, displays complete images and enables four-second scrolling only after render', async () => {
  const env = setup(null, Array.from({ length: 10 }, (_, index) => banner(String(index))))
  await env.mounted.exposed.value.show(); await settle()
  expect(findAll(env.mounted.root, node => node.type === 'swiper-item')).toHaveLength(9)
  expect(env.imagePath).toHaveBeenCalledTimes(3)
  expect(swiper(env.mounted.root).props.autoplay).toBe(false)
  expect(swiper(env.mounted.root).props.style).toEqual({ height: 'calc((750rpx - 2 * var(--linjian-space-page, 24rpx)) / 3)' })
  const image = bannerImage(env.mounted.root)
  expect(image.props.mode).toBe('aspectFit')
  imageEvent(image, 'onLoad'); await settle()
  expect(swiper(env.mounted.root).props.autoplay).toBe(true)
  expect(swiper(env.mounted.root).props.interval).toBe(4000)
  expect(swiper(env.mounted.root).props.duration).toBe(400)
  expect(swiper(env.mounted.root).props.circular).toBe(true)
  expect(env.event).toHaveBeenCalledOnce()
})

it('treats a legacy home destination as an image preview without a details button', async () => {
  const env = setup(null, [banner('one', { action: { kind: 'internal_page', page: 'feed' } })])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle()
  expect(swiper(env.mounted.root).props.autoplay).toBe(false)
  expect(swiper(env.mounted.root).props.circular).toBe(false)
  expect(swiper(env.mounted.root).props['indicator-dots']).toBe(false)
  tap(image); await settle()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(1)
  expect(env.executeBannerAction).not.toHaveBeenCalled()
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '关闭')[0]); await settle()
  expect(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '查看详情')).toHaveLength(0)
  expect(env.imagePath).toHaveBeenCalledOnce()
  expect(env.event.mock.calls.map(([, event]) => event.event_type)).toEqual(['view', 'click'])
})

it('opens a post from the banner and prevents duplicate navigation', async () => {
  const action = { kind: 'internal_page', page: 'post', object_id: '50000000-0000-0000-0000-000000000001' }
  const env = setup(null, [banner('one', { action })])
  const pending = deferred<void>()
  env.executeBannerAction.mockReturnValueOnce(pending.promise)
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle()
  tap(image); tap(image); await settle()
  expect(env.executeBannerAction).toHaveBeenCalledExactlyOnceWith(action, 'school')
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  expect(env.event.mock.calls.map(([, event]) => event.event_type)).toEqual(['view', 'click'])
  pending.resolve(); await settle()
})

it('reports unavailable post targets without opening or counting a click', async () => {
  const action = { kind: 'internal_page', page: 'post', object_id: '50000000-0000-0000-0000-000000000001' }
  const env = setup(null, [banner('one', { action, action_available: false })])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle(); tap(image); await settle()
  expect(env.showToast).toHaveBeenCalledWith({ title: '目标内容已不可用', icon: 'none' })
  expect(env.executeBannerAction).not.toHaveBeenCalled()
  expect(env.event.mock.calls.map(([, event]) => event.event_type)).toEqual(['view'])
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
})

it('rejects malformed destinations without navigating or recording a click', async () => {
  const env = setup(null, [banner('one', { action: { kind: 'internal_page', page: 'post', object_id: 'bad-id' } })])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle(); tap(image); await settle()
  expect(env.showToast).toHaveBeenCalledWith({ title: '广告入口不可用', icon: 'none' })
  expect(env.executeBannerAction).not.toHaveBeenCalled()
  expect(env.event.mock.calls.map(([, event]) => event.event_type)).toEqual(['view'])
})

it('reports a failed post navigation and allows a retry', async () => {
  const action = { kind: 'internal_page', page: 'post', object_id: '50000000-0000-0000-0000-000000000001' }
  const env = setup(null, [banner('one', { action })])
  env.executeBannerAction.mockRejectedValueOnce(new Error('导航失败'))
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle(); tap(image); await settle()
  expect(env.showToast).toHaveBeenCalledWith({ title: '帖子详情打开失败，请重试', icon: 'none' })
  tap(image); await settle()
  expect(env.executeBannerAction).toHaveBeenCalledTimes(2)
})

it('pauses on touch and preview, does not open after a swipe, and resumes on closing', async () => {
  const env = setup(null, [banner('one'), banner('two')])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root), slider = swiper(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle()
  ;(slider.props.onTouchstart as (event: unknown) => void)({ touches: [{ clientX: 100, clientY: 20 }] }); await settle()
  expect(slider.props.autoplay).toBe(false)
  ;(slider.props.onTouchmove as (event: unknown) => void)({ touches: [{ clientX: 50, clientY: 20 }] })
  ;(slider.props.onTouchend as () => void)()
  tap(image); await settle()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  ;(slider.props.onTouchstart as (event: unknown) => void)({})
  ;(slider.props.onTouchcancel as () => void)()
  tap(image); await settle()
  expect(slider.props.autoplay).toBe(false)
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '关闭')[0]); await settle()
  expect(slider.props.autoplay).toBe(true)
  expect(env.event.mock.calls.filter(([, event]) => event.event_type === 'view')).toHaveLength(1)
})

it('retries one failed image and ignores old render events and school responses', async () => {
  const env = setup(null, [banner('one')])
  await env.mounted.exposed.value.show(); await settle()
  const old = bannerImage(env.mounted.root)
  imageEvent(old, 'onError'); await settle()
  expect(env.event).not.toHaveBeenCalled()
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '重试广告图片')[0]); await settle()
  imageEvent(old, 'onLoad'); await settle()
  expect(env.event).not.toHaveBeenCalled()
  const next = bannerImage(env.mounted.root)
  imageEvent(next, 'onLoad'); await settle()
  tap(next); await settle()
  env.change(); await settle()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  expect(swiper(env.mounted.root)).toBeUndefined()
  expect(env.imagePath).toHaveBeenCalledTimes(2)
})

it('preserves the current resource when an earlier banner expires and closes an expired preview', async () => {
  const env = setup(null, [banner('one', { ends_at: '2026-11-30T04:00:01Z' }), banner('two', { ends_at: '2026-11-30T04:00:03Z' })])
  env.imagePath.mockImplementation(async (_school, source) => `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  const slider = swiper(env.mounted.root)
  ;(slider.props.onChange as (event: unknown) => void)({ detail: { current: 1, source: 'autoplay' } })
  const second = bannerImage(env.mounted.root, '/two-local')
  imageEvent(second, 'onLoad'); tap(second); await settle()
  await vi.advanceTimersByTimeAsync(1010)
  expect(slider.props.current).toBe(0)
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(2000)
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  expect(swiper(env.mounted.root)).toBeUndefined()
})

it('never counts or opens a banner covered by the QR dialog and resumes when dismissed', async () => {
  const env = setup({ popup_strategy: 'always' }, [banner('one'), banner('two')])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); tap(image); await settle()
  expect(env.event).not.toHaveBeenCalled()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(1)
  expect(swiper(env.mounted.root).props.autoplay).toBe(false)
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '关闭')[0]); await settle()
  expect(env.event).toHaveBeenCalledOnce()
  expect(swiper(env.mounted.root).props.autoplay).toBe(true)
})

function dialogs(root: TestNode) { return findAll(root, node => node.props.role === 'dialog') }
function close(root: TestNode) { tap(findAll(root, node => node.type === 'button' && text(node) === '关闭')[0]) }

it('queues repeated QR requests behind a banner preview and never mounts two dialogs', async () => {
  const env = setup({}, [banner('one'), banner('two')])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); tap(image); await settle()
  env.manualQr(); env.manualQr(); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(qrImage(env.mounted.root)).toBeUndefined()
  expect(env.setStorageSync).not.toHaveBeenCalled()
  expect(env.imagePath).toHaveBeenCalledTimes(2)
  close(env.mounted.root); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(qrImage(env.mounted.root)).toBeDefined()
  expect(env.imagePath).toHaveBeenCalledTimes(3)
  imageEvent(qrImage(env.mounted.root), 'onLoad'); await settle()
  expect(env.setStorageSync).toHaveBeenCalledOnce()
  close(env.mounted.root); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(0)
  expect(swiper(env.mounted.root).props.autoplay).toBe(true)
  expect(env.event.mock.calls.filter(([, event]) => event.event_type === 'view')).toHaveLength(1)
})

it('keeps both valid resources and the banner preview after a failed refresh, then expires them independently', async () => {
  const env = setup({ ends_at: '2026-11-30T04:00:02Z' }, [banner('one', { ends_at: '2026-11-30T04:00:04Z' })])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); tap(image); await settle()
  env.display.mockRejectedValueOnce(new Error('offline'))
  await env.mounted.exposed.value.refresh(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(swiper(env.mounted.root)).toBeDefined()
  expect(env.imagePath).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(2010)
  expect(env.available).toHaveBeenLastCalledWith(false)
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(2000)
  expect(dialogs(env.mounted.root)).toHaveLength(0)
  expect(swiper(env.mounted.root)).toBeUndefined()
})

it('does not repeat an always QR popup on refresh or reload images when only banner order and action availability change', async () => {
  const env = setup({ popup_strategy: 'always' }, [banner('one'), banner('two', { action: { kind: 'internal_page', page: 'post', object_id: '50000000-0000-0000-0000-000000000001' } })])
  env.imagePath.mockImplementation(async (_school, source) => `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  imageEvent(qrImage(env.mounted.root), 'onLoad'); close(env.mounted.root); await settle()
  const slider = swiper(env.mounted.root)
  ;(slider.props.onChange as (event: unknown) => void)({ detail: { current: 1 } })
  imageEvent(bannerImage(env.mounted.root, '/two-local'), 'onLoad'); await settle()
  const original = await env.display.mock.results[0].value
  env.display.mockResolvedValueOnce({ ...original, banners: [{ ...original.banners[1], action_available: false }, original.banners[0]] })
  await env.mounted.exposed.value.refresh(); await settle()
  expect(slider.props.current).toBe(0)
  expect(dialogs(env.mounted.root)).toHaveLength(0)
  expect(env.imagePath).toHaveBeenCalledTimes(3)
  expect(env.setStorageSync).toHaveBeenCalledOnce()
  expect(env.event.mock.calls.filter(([, event]) => event.event_type === 'view')).toHaveLength(1)
  expect(text(env.mounted.root)).toContain('目标内容已不可用')
})

it('keeps the QR dialog and frequency state while banner content changes, and preserves banners when only QR content changes', async () => {
  const env = setup({ popup_strategy: 'always' }, [banner('one'), banner('two')])
  await env.mounted.exposed.value.show(); await settle()
  const qr = qrImage(env.mounted.root)
  imageEvent(qr, 'onLoad'); await settle()
  const original = await env.display.mock.results[0].value
  env.display.mockResolvedValueOnce({ ...original, banners: [original.banners[1]] })
  await env.mounted.exposed.value.refresh(); await settle()
  expect(qrImage(env.mounted.root)).toBe(qr)
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(env.imagePath).toHaveBeenCalledTimes(3)
  close(env.mounted.root); await settle()
  const currentImage = bannerImage(env.mounted.root)
  imageEvent(currentImage, 'onLoad'); tap(currentImage); await settle()
  env.display.mockResolvedValueOnce({ ...original, banners: [original.banners[1]], qrcode: { ...original.qrcode, title: '新的二维码标题', revision: 2 } })
  await env.mounted.exposed.value.refresh(); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(env.imagePath).toHaveBeenCalledTimes(3)
  expect(env.setStorageSync).toHaveBeenCalledOnce()
})

it.each(['expiry', 'scope', 'hide'])('drops a QR queued behind a banner after %s', async reason => {
  const env = setup({ ends_at: '2026-11-30T04:00:01Z' }, [banner('one')])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); tap(image); await settle()
  env.manualQr(); await settle()
  if (reason === 'expiry') { await vi.advanceTimersByTimeAsync(1010); close(env.mounted.root) }
  else if (reason === 'scope') env.change()
  else env.mounted.exposed.value.hide()
  await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(0)
  expect(qrImage(env.mounted.root)).toBeUndefined()
  expect(env.imagePath).toHaveBeenCalledOnce()
  expect(env.setStorageSync).not.toHaveBeenCalled()
})

it('changes QR dialog to a controlled QR preview and back without triggering a native preview or touching banners', async () => {
  const env = setup({ popup_strategy: 'always' }, [banner('one')])
  await env.mounted.exposed.value.show(); await settle()
  const qr = qrImage(env.mounted.root)
  imageEvent(qr, 'onLoad'); await settle()
  tap(qr); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(qrImage(env.mounted.root)).toBeUndefined()
  const image = findAll(env.mounted.root, node => node.type === 'image' && node.props['show-menu-by-longpress'] === true)[0]
  expect(image).toBeDefined()
  expect(env.previewImage).not.toHaveBeenCalled()
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '返回二维码')[0]); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(qrImage(env.mounted.root)).toBeDefined()
  expect(swiper(env.mounted.root)).toBeDefined()
  expect(env.imagePath).toHaveBeenCalledTimes(2)
  env.mounted.exposed.value.hide(); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(0)
})

it('rejects old native events immediately on a scope change before the next component render', async () => {
  const env = setup({ popup_strategy: 'always' }, [banner('one')])
  await env.mounted.exposed.value.show(); await settle()
  const oldQr = qrImage(env.mounted.root), oldBanner = bannerImage(env.mounted.root)
  env.change()
  imageEvent(oldQr, 'onLoad'); imageEvent(oldBanner, 'onLoad'); tap(oldBanner)
  env.manualQr()
  await settle()
  expect(env.setStorageSync).not.toHaveBeenCalled()
  expect(env.event).not.toHaveBeenCalled()
  expect(dialogs(env.mounted.root)).toHaveLength(0)
})

it('does not let an old banner download replace refreshed artwork or disturb an open QR', async () => {
  const env = setup({ popup_strategy: 'always' }, [banner('one')]), oldDownload = deferred<string>()
  env.imagePath.mockImplementation(async (_school, source) => source === '/one' ? oldDownload.promise : `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  imageEvent(qrImage(env.mounted.root), 'onLoad'); await settle()
  const original = await env.display.mock.results[0].value
  env.display.mockResolvedValueOnce({ ...original, banners: [banner('one', { image_url: '/new-artwork', revision: 2 })] })
  await env.mounted.exposed.value.refresh(); await settle()
  oldDownload.resolve('/stale-artwork'); await settle()
  expect(findAll(env.mounted.root, node => node.type === 'image' && node.props.src === '/stale-artwork')).toHaveLength(0)
  expect(bannerImage(env.mounted.root, '/new-artwork-local')).toBeDefined()
  expect(qrImage(env.mounted.root)).toBeDefined()
  expect(env.setStorageSync).toHaveBeenCalledOnce()
})

it('does not create a new automatic popup opportunity when QR configuration first appears during a refresh', async () => {
  const env = setup(null, [banner('one')])
  await env.mounted.exposed.value.show(); await settle()
  env.display.mockResolvedValueOnce({ server_time: new Date().toISOString(), banners: [banner('one')], qrcode: { id: 'new-qr', title: '新配置群', active: true, image_url: '/new-qr', popup_strategy: 'always' } })
  await env.mounted.exposed.value.refresh(); await settle()
  expect(env.available).toHaveBeenLastCalledWith(true)
  expect(dialogs(env.mounted.root)).toHaveLength(0)
  expect(env.imagePath).toHaveBeenCalledOnce()
  env.manualQr(); await settle()
  expect(dialogs(env.mounted.root)).toHaveLength(1)
  expect(env.imagePath).toHaveBeenCalledTimes(2)
})
