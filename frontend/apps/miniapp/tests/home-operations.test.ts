import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineComponent, h } from 'vue'
import * as concurrency from '../src/shared/concurrency'
import { useHomeDisplay } from '../src/features/operations/use-home-display'
import { useHomeOverlay } from '../src/features/operations/use-home-overlay'
import * as bannerCache from '../src/features/operations/home-banner-cache'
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

function setup(banners: Record<string, unknown>[] = [], entries: Record<string, unknown>[] = [], home_popups: HomePopupCandidate[] = []) {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-30T04:00:00Z'))
  const available = vi.fn(), display = vi.fn().mockResolvedValue({
    server_time: new Date().toISOString(), banners, home_popups, customer: { enabled: true, service: '/service', business: '/business' },
    home_entries: { id: 'school', revision: 1, carousel: { autoplay: true, interval_seconds: 5 }, items: entries },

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
  const pruneBannerImages = vi.fn()
  const media = {
    imagePath, releaseImages, invalidateImage: vi.fn(), removeBannerImage: vi.fn(), pruneBannerImages,
    bannerImageKey: (image: { image_url: string }) => image.image_url,
    bannerImagePath: (school: string, image: { image_url: string }) => imagePath(school, image.image_url),
  }
  const imagePreview = component(new URL('../src/features/operations/ImagePreview.vue', import.meta.url))
  const bannerPreview = component(new URL('../src/features/operations/BannerPreview.vue', import.meta.url), { './ImagePreview.vue': { default: imagePreview } })
  const common = { './api': api, './policy': policy, './home-banner-cache': bannerCache, '../media/files': media, '../school-context/context': context, '../identity/session': { session } }
  const homeEntries = component(new URL('../src/features/operations/HomeEntries.vue', import.meta.url), {
    ...common, './ImagePreview.vue': { default: imagePreview }, './banner-actions': { executeBannerAction },
    './service-actions': { executeMiniProgram },
    './ServiceIcon.vue': { default: defineComponent({ render: () => h('image') }) },
  })
  const bannersComponent = component(new URL('../src/features/operations/HomeBannerCarousel.vue', import.meta.url), {
    ...common, '../../shared/concurrency': concurrency, './banner-actions': { executeBannerAction }, '../identity/return-target': { validPostTarget: (school: string, id: string) => school === 'school' && /^[0-9a-f-]{36}$/.test(id) }, './BannerPreview.vue': { default: bannerPreview },
  })
  const popupComponent = component(new URL('../src/features/operations/HomePopups.vue', import.meta.url), {
    ...common, './home-popup-policy': homePopupPolicy, './banner-actions': { executeBannerAction },
    './ImagePreview.vue': { default: imagePreview },
  })
  const operations = component(new URL('../src/features/operations/HomeOperations.vue', import.meta.url), {
    ...common, './use-home-display': { useHomeDisplay }, './use-home-overlay': { useHomeOverlay },
    './HomeBannerCarousel.vue': { default: bannersComponent },
    './HomePopups.vue': { default: popupComponent },
    '../../app/home-foreground': { homeForeground: { backgroundCount: 0 } },
    './HomeEntries.vue': { default: homeEntries },
    './HomeShortcuts.vue': { default: defineComponent({ setup(_, { expose }) {
      expose({ show: vi.fn(), hide: vi.fn(), pause: vi.fn(), refresh: vi.fn() })
      return () => null
    } }) },
  })
  const mounted = mount(operations, { popupReady: true })
  cleanup.push(mounted.unmount)
  const change = () => { scope += ':next'; context.schoolContext.id = 'next-school'; session.user = { id: 'next-user' }; scopeListeners.forEach(callback => callback()) }
  return { mounted, available, display, imagePath, releaseImages, getStorageSync, setStorageSync, showToast, previewImage, change, event, homePopupEvent, executeBannerAction, resolveHomeEntry, executeMiniProgram, pruneBannerImages }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}
async function settle() { await vi.advanceTimersByTimeAsync(0) }

function popupCandidate(overrides: Partial<HomePopupCandidate> = {}): HomePopupCandidate {
  const id = overrides.id ?? '50000000-0000-0000-0000-000000000001'
  return {
    id, school_id: 'school', image_url: `/api/v1/schools/school/home-popup-images/${id}?revision=2`, style: 'qrcode', title: '迎新活动', content: '扫码加入',
    publication: 2, reminder: 1, priority: 0, sort_order: 0, starts_at: null, ends_at: null,
    strategy: 'daily', interval_days: 1, alt: '', action_label: '', action: { kind: 'none' }, action_available: true, ...overrides,
  }
}

function popupImageEvent(image: TestNode, type: 'onLoad' | 'onError') {
  ;(image.props[type] as (event: unknown) => void)({ currentTarget: { dataset: { turn: image.props['data-turn'] } } })
}

it.each([false, true])('preloads the popup QR and waits for both feed and image readiness (feed first: %s)', async (feedFirst) => {
  const popup = popupCandidate()
  const env = setup([], [], [popup])
  env.getStorageSync.mockReturnValue(0)
  env.mounted.props.popupReady = false
  const download = deferred<string>()
  env.imagePath.mockReturnValueOnce(download.promise)
  await env.mounted.exposed.value.show(); await settle()
  expect(text(env.mounted.root)).not.toContain(popup.title)
  expect(env.imagePath).toHaveBeenCalledExactlyOnceWith('school', popup.image_url, expect.any(Object), undefined, 'background')
  if (feedFirst) { env.mounted.props.popupReady = true; await settle() }
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  download.resolve('/local-qr'); await settle()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  const image = findAll(env.mounted.root, node => node.type === 'image' && node.props.src === '/local-qr')[0]
  expect(image.props['show-menu-by-longpress']).toBe(true)
  expect(env.homePopupEvent).not.toHaveBeenCalled()
  popupImageEvent(image, 'onLoad'); await settle()
  if (!feedFirst) {
    expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
    expect(env.homePopupEvent).not.toHaveBeenCalled()
    env.mounted.props.popupReady = true; await settle()
  }
  expect(env.imagePath).toHaveBeenCalledOnce()
  expect(text(env.mounted.root)).toContain(popup.title)
  expect(text(env.mounted.root)).toContain(popup.content)
  expect(env.homePopupEvent).toHaveBeenCalledWith('school', expect.objectContaining({ resource_id: popup.id, publication: 2, entry: 'auto', event_type: 'view' }))
  tap(image); await settle()
  expect(text(env.mounted.root)).toContain('返回弹窗')
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '返回弹窗')[0]); await settle()
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '关闭')[0]); await settle()
  expect(text(env.mounted.root)).not.toMatch(/校园公告|校内互助群|迎新活动/)
})

it('skips a popup whose image fails to render and shows an eligible text-only fallback', async () => {
  const popup = popupCandidate(), fallback = popupCandidate({ id: 'fallback', priority: -1, title: '文字通知', style: 'text', image_url: null })
  const env = setup([], [], [popup, fallback])
  env.getStorageSync.mockReturnValue(0)
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  popupImageEvent(image, 'onError'); await settle()
  popupImageEvent(image, 'onLoad'); await settle()
  expect(text(env.mounted.root)).not.toContain(popup.title)
  expect(text(env.mounted.root)).toContain(fallback.title)
  expect(env.homePopupEvent.mock.calls.map(([, event]) => [event.resource_id, event.event_type])).toEqual([[popup.id, 'asset_failure'], [fallback.id, 'view']])
})
function imageEvent(image: TestNode, type: 'onLoad' | 'onError') {
  const handler = image.props[type] as (event: unknown) => void
  handler({ currentTarget: { dataset: { generation: image.props['data-generation'], resource: image.props['data-resource'], attempt: image.props['data-attempt'] } } })
}

it('uses component-safe class selectors in shortcut component styles', () => {
  const source = readFileSync(new URL('../src/features/operations/HomeEntries.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).toMatch(/\.entry-close\s*\{[^}]*min-height:\s*44px;[^}]*margin:\s*0/)
  expect(styles).not.toMatch(/(?:^|[,{\s])(?:button|text|view|image|navigator|swiper|swiper-item|scroll-view)(?:$|[\s.#:\[])/m)
})

it('renders four shortcuts across two swipeable pages and supports exactly the configured actions', async () => {
  const entry = (id: string, action: object) => ({ id, title: id, icon_key: 'star', promoted: false, ends_at: null, action })
  const internal = { kind: 'internal_page', page: 'post', object_id: '50000000-0000-0000-0000-000000000001' }
  const env = setup([], [entry('校内页面', internal), entry('活动图片', { kind: 'image', image_url: '/uploaded-event', description: '海报' }), entry('合作小程序', { kind: 'mini_program', target_title: '校友小程序' }), entry('末页链接', internal)])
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
  const env = setup([], [target])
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
  const env = setup([], [{ id: 'image', title: '活动图片', icon_key: 'star', ends_at: null, action: { kind: 'image', image_url: '/event', description: '海报' } }])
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

it('does not read contact configuration on the homepage', async () => {
  const env = setup()
  await env.mounted.exposed.value.show(); await settle()
  expect(text(env.mounted.root)).not.toMatch(/平台客服|商务合作|本校交流群/)
  expect(env.imagePath).not.toHaveBeenCalled()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
})

it('shows the first banner and loads only one image at a time, including native rendering', async () => {
  const env = setup([
    { id: 'fast', active: true, image_url: '/fast' },
    { id: 'slow', active: true, image_url: '/slow' },
  ])
  const slow = deferred<string>()
  env.imagePath.mockImplementation(async (_school, source) => source === '/slow' ? slow.promise : '/fast-local')
  const showing = env.mounted.exposed.value.show(); await settle()
  expect(env.imagePath.mock.calls.map(([, source]) => source)).toEqual(['/fast'])
  expect(findAll(env.mounted.root, node => node.type === 'image').map(node => node.props.src)).toEqual(['/fast-local'])
  imageEvent(bannerImage(env.mounted.root, '/fast-local'), 'onLoad'); await settle()
  expect(env.imagePath.mock.calls.map(([, source]) => source)).toEqual(['/fast', '/slow'])
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL * 2)
  expect(swiper(env.mounted.root).props.current).toBe(0)
  slow.resolve('/slow-local'); await showing; await settle()
  expect(findAll(env.mounted.root, node => node.type === 'image')).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL * 2)
  expect(swiper(env.mounted.root).props.current).toBe(0)
  imageEvent(bannerImage(env.mounted.root, '/slow-local'), 'onLoad'); await settle()
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL)
  expect(swiper(env.mounted.root).props.current).toBe(1)
})

function banner(id: string, extra: Record<string, unknown> = {}) { return { id, title: `广告${id}`, active: true, image_url: `/${id}`, action: { kind: 'none' }, ...extra } }
function swiper(root: TestNode) { return findAll(root, node => node.type === 'swiper')[0] }
function bannerImage(root: TestNode, source = '/local-qr') { return findAll(root, node => node.type === 'image' && node.props.src === source)[0] }

const cacheKey = 'linjian:miniapp:home-banners:v2:school'

it('keeps the rendered banner and its height across a same-scope warm entry', async () => {
  const configured = [banner('first')]
  const env = setup(configured)
  await env.mounted.exposed.value.show(); await settle()
  imageEvent(bannerImage(env.mounted.root), 'onLoad'); await settle()
  const rendered = bannerImage(env.mounted.root)
  const height = swiper(env.mounted.root).props.style
  env.mounted.exposed.value.hide(); await settle()
  expect(bannerImage(env.mounted.root)).toBe(rendered)
  expect(swiper(env.mounted.root).props.style).toEqual(height)
  const refreshed = await env.display()
  const newData = deferred<Awaited<ReturnType<typeof env.display>>>()
  env.display.mockReturnValueOnce(newData.promise)
  const revalidate = env.mounted.exposed.value.show(); await settle()
  expect(bannerImage(env.mounted.root)).toBe(rendered)
  newData.resolve(refreshed); await revalidate; await settle()
  expect(bannerImage(env.mounted.root)).toBe(rendered)
  env.change(); await settle()
  expect(swiper(env.mounted.root)).toBeUndefined()
})

it('renders cached banners before the request settles and replaces them with the fresh response', async () => {
  const env = setup()
  const cached = banner('cached'), fresh = banner('fresh')
  env.getStorageSync.mockImplementation(key => key === cacheKey ? { version: 2, banners: [cached] } : 0)
  env.imagePath.mockImplementation(async (_school, source) => `/local${source}`)
  const request = deferred<unknown>()
  env.display.mockReturnValueOnce(request.promise)
  const showing = env.mounted.exposed.value.show(); await settle()
  expect(bannerImage(env.mounted.root, '/local/cached')).toBeDefined()
  expect(env.display).toHaveBeenCalledExactlyOnceWith('school', true, 'scope')
  expect(env.setStorageSync).not.toHaveBeenCalled()
  request.resolve({ server_time: new Date().toISOString(), banners: [fresh] })
  await showing; await settle()
  expect(bannerImage(env.mounted.root, '/local/cached')).toBeUndefined()
  expect(bannerImage(env.mounted.root, '/local/fresh')).toBeDefined()
  expect(env.setStorageSync).toHaveBeenLastCalledWith(cacheKey, { version: 2, banners: [fresh] })
  await env.mounted.exposed.value.refresh(); await settle()
  expect(swiper(env.mounted.root)).toBeUndefined()
  expect(env.setStorageSync).toHaveBeenLastCalledWith(cacheKey, { version: 2, banners: [] })
  expect(env.pruneBannerImages).toHaveBeenLastCalledWith('school', [])
})

it('keeps a usable cache without showing a failure notice', async () => {
  const env = setup()
  env.getStorageSync.mockReturnValue({ version: 2, banners: [banner('cached')] })
  env.display.mockRejectedValue(new Error('offline'))
  await env.mounted.exposed.value.show(); await settle()
  expect(bannerImage(env.mounted.root)).toBeDefined()
  expect(text(env.mounted.root)).not.toContain('展示配置加载失败')
  expect(env.setStorageSync).not.toHaveBeenCalled()
})

it.each([1, 2])('rejects a legacy banner cache payload (version %s)', async version => {
  const env = setup()
  const oldKey = 'linjian:miniapp:home-banners:v1:school'
  const oldAction = { kind: 'internal_page', page: 'feed', object_id: null }
  env.getStorageSync.mockImplementation(key => {
    if (key === oldKey) return { version: 1, banners: [banner('old-key')] }
    if (key === cacheKey) return { version, banners: [version === 1 ? banner('old-version') : banner('old-action', { action: oldAction })] }
    return undefined
  })
  env.display.mockRejectedValue(new Error('offline'))
  await env.mounted.exposed.value.show(); await settle()
  expect(env.getStorageSync).toHaveBeenCalledWith(cacheKey)
  expect(env.getStorageSync).not.toHaveBeenCalledWith(oldKey)
  expect(swiper(env.mounted.root)).toBeUndefined()
})

it('keeps the rendered banner during replacement, blocks its action, and prunes after handoff', async () => {
  const old = banner('one')
  const replacement = { ...old, image_url: '/new-image' }
  const env = setup([old])
  env.imagePath.mockImplementation(async (_school, source) => `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  const rendered = bannerImage(env.mounted.root, '/one-local')
  imageEvent(rendered, 'onLoad'); await settle()
  const slider = swiper(env.mounted.root)
  env.display.mockResolvedValueOnce({ server_time: new Date().toISOString(), banners: [replacement] })
  await env.mounted.exposed.value.refresh(); await settle()
  const candidate = bannerImage(env.mounted.root, '/new-image-local')
  expect(bannerImage(env.mounted.root, '/one-local')).toBe(rendered)
  expect(swiper(env.mounted.root)).toBe(slider)
  expect(env.pruneBannerImages).toHaveBeenLastCalledWith('school', [replacement, old])
  tap(rendered); await settle()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  imageEvent(candidate, 'onError'); await settle()
  expect(bannerImage(env.mounted.root, '/one-local')).toBe(rendered)
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '重试广告图片')[0]); await settle()
  imageEvent(candidate, 'onLoad'); await settle()
  expect(bannerImage(env.mounted.root, '/one-local')).toBe(rendered)
  imageEvent(bannerImage(env.mounted.root, '/new-image-local'), 'onLoad'); await settle()
  expect(bannerImage(env.mounted.root, '/one-local')).toBeUndefined()
  expect(swiper(env.mounted.root)).toBe(slider)
  expect(env.pruneBannerImages).toHaveBeenLastCalledWith('school', [replacement])
})

it('fetches directly without a usable cache and ignores late responses after switching schools', async () => {
  const env = setup()
  env.getStorageSync.mockImplementation(key => key === cacheKey ? { version: 2, banners: [banner('expired', { ends_at: '2026-11-30T04:00:00Z' })] } : undefined)
  env.display.mockRejectedValueOnce(new Error('offline'))
  await env.mounted.exposed.value.show(); await settle()
  expect(swiper(env.mounted.root)).toBeUndefined()
  expect(env.display).toHaveBeenCalledExactlyOnceWith('school', true, 'scope')
  expect(text(env.mounted.root)).not.toContain('展示配置加载失败')
  const request = deferred<unknown>()
  env.display.mockReturnValueOnce(request.promise)
  const refreshing = env.mounted.exposed.value.refresh(); await settle()
  env.change()
  request.resolve({ server_time: new Date().toISOString(), banners: [banner('old')] })
  await refreshing; await settle()
  expect(env.setStorageSync).not.toHaveBeenCalled()
  await env.mounted.exposed.value.show(); await settle()
  expect(env.getStorageSync).toHaveBeenCalledWith(`${cacheKey.replace(/school$/, '')}next-school`)
  expect(swiper(env.mounted.root)).toBeUndefined()
})

it('caps banners at nine and only preloads the next slide after each advance', async () => {
  const env = setup(Array.from({ length: 10 }, (_, index) => banner(String(index))))
  env.imagePath.mockImplementation(async (_school, source) => `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  expect(findAll(env.mounted.root, node => node.type === 'swiper-item')).toHaveLength(9)
  expect(env.imagePath).toHaveBeenCalledTimes(1)
  expect(swiper(env.mounted.root).props.style).toEqual({ height: 'calc((750rpx - 2 * var(--linjian-space-page, 24rpx)) / 3)' })
  const image = bannerImage(env.mounted.root, '/0-local')
  expect(image.props.mode).toBe('aspectFit')
  imageEvent(image, 'onLoad'); await settle()
  expect(env.imagePath.mock.calls.map(([, source]) => source)).toEqual(['/0', '/1'])
  imageEvent(bannerImage(env.mounted.root, '/1-local'), 'onLoad'); await settle()
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL - 1)
  expect(swiper(env.mounted.root).props.current).toBe(0)
  expect(env.event).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(1)
  expect(swiper(env.mounted.root).props.current).toBe(1)
  expect(env.imagePath.mock.calls.map(([, source]) => source)).toEqual(['/0', '/1', '/2'])
  expect(swiper(env.mounted.root).props.duration).toBe(400)
  expect(swiper(env.mounted.root).props.circular).toBe(true)
})

it('shows an image preview without a details button for an actionless banner', async () => {
  const env = setup([banner('one', { action: { kind: 'none' } })])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle()
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL)
  expect(swiper(env.mounted.root).props.current).toBe(0)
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
  const env = setup([banner('one', { action })])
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
  const env = setup([banner('one', { action, action_available: false })])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle(); tap(image); await settle()
  expect(env.showToast).toHaveBeenCalledWith({ title: '目标内容已不可用', icon: 'none' })
  expect(env.executeBannerAction).not.toHaveBeenCalled()
  expect(env.event.mock.calls.map(([, event]) => event.event_type)).toEqual(['view'])
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
})

it('rejects malformed destinations without navigating or recording a click', async () => {
  const env = setup([banner('one', { action: { kind: 'internal_page', page: 'post', object_id: 'bad-id' } })])
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle(); tap(image); await settle()
  expect(env.showToast).toHaveBeenCalledWith({ title: '广告入口不可用', icon: 'none' })
  expect(env.executeBannerAction).not.toHaveBeenCalled()
  expect(env.event.mock.calls.map(([, event]) => event.event_type)).toEqual(['view'])
})

it('reports a failed post navigation and allows a retry', async () => {
  const action = { kind: 'internal_page', page: 'post', object_id: '50000000-0000-0000-0000-000000000001' }
  const env = setup([banner('one', { action })])
  env.executeBannerAction.mockRejectedValueOnce(new Error('导航失败'))
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle(); tap(image); await settle()
  expect(env.showToast).toHaveBeenCalledWith({ title: '帖子详情打开失败，请重试', icon: 'none' })
  tap(image); await settle()
  expect(env.executeBannerAction).toHaveBeenCalledTimes(2)
})

it('pauses on touch and preview, does not open after a swipe, and resumes on closing', async () => {
  const env = setup([banner('one'), banner('two')])
  env.imagePath.mockImplementation(async (_school, source) => `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  const image = bannerImage(env.mounted.root, '/one-local'), slider = swiper(env.mounted.root)
  imageEvent(image, 'onLoad'); await settle()
  imageEvent(bannerImage(env.mounted.root, '/two-local'), 'onLoad'); await settle()
  ;(slider.props.onTouchstart as (event: unknown) => void)({ touches: [{ clientX: 100, clientY: 20 }] }); await settle()
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL)
  expect(slider.props.current).toBe(0)
  ;(slider.props.onTouchmove as (event: unknown) => void)({ touches: [{ clientX: 50, clientY: 20 }] })
  ;(slider.props.onTouchend as () => void)()
  tap(image); await settle()
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  ;(slider.props.onTouchstart as (event: unknown) => void)({})
  ;(slider.props.onTouchcancel as () => void)()
  tap(image); await settle()
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL)
  expect(slider.props.current).toBe(0)
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '关闭')[0]); await settle()
  expect(env.event.mock.calls.filter(([, event]) => event.event_type === 'view')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL)
  expect(slider.props.current).toBe(1)
})

it('holds the current banner if the preloaded image fails and still allows a manual retry', async () => {
  const env = setup([banner('one'), banner('two')])
  env.imagePath.mockImplementation(async (_school, source) => `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  imageEvent(bannerImage(env.mounted.root, '/one-local'), 'onLoad'); await settle()
  imageEvent(bannerImage(env.mounted.root, '/two-local'), 'onLoad'); await settle()
  const slider = swiper(env.mounted.root)
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL - 1)
  imageEvent(bannerImage(env.mounted.root, '/two-local'), 'onError'); await settle()
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL)
  expect(slider.props.current).toBe(0)
  ;(slider.props.onChange as (event: unknown) => void)({ detail: { current: 1, source: 'touch' } }); await settle()
  expect(slider.props.current).toBe(1)
  tap(findAll(env.mounted.root, node => node.type === 'button' && text(node) === '重试广告图片')[0]); await settle()
  imageEvent(bannerImage(env.mounted.root, '/two-local'), 'onLoad'); await settle()
  await vi.advanceTimersByTimeAsync(HOME_BANNER_INTERVAL)
  expect(slider.props.current).toBe(0)
})

it('retries one failed image and ignores old render events and school responses', async () => {
  const env = setup([banner('one')])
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
  const env = setup([banner('one', { ends_at: '2026-11-30T04:00:01Z' }), banner('two', { ends_at: '2026-11-30T04:00:03Z' })])
  env.imagePath.mockImplementation(async (_school, source) => `${source}-local`)
  await env.mounted.exposed.value.show(); await settle()
  const slider = swiper(env.mounted.root)
  imageEvent(bannerImage(env.mounted.root, '/one-local'), 'onLoad'); await settle()
  ;(slider.props.onChange as (event: unknown) => void)({ detail: { current: 1, source: 'touch' } }); await settle()
  const second = bannerImage(env.mounted.root, '/two-local')
  imageEvent(second, 'onLoad')
  ;(slider.props.onTouchstart as (event: unknown) => void)({})
  ;(slider.props.onTouchend as () => void)()
  tap(second); await settle()
  await vi.advanceTimersByTimeAsync(1010)
  expect(slider.props.current).toBe(0)
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(2000)
  expect(findAll(env.mounted.root, node => node.props.role === 'dialog')).toHaveLength(0)
  expect(swiper(env.mounted.root)).toBeUndefined()
})
