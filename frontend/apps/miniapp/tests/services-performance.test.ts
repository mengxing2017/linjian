import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import * as concurrency from '../src/shared/concurrency'
import * as pageWindow from '../src/shared/page-window'
import { executeBannerAction } from '../src/features/operations/banner-actions'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

async function settle() {
  for (let index = 0; index < 16; index++) await Promise.resolve()
  await nextTick()
}

const schoolId = '40000000-0000-0000-0000-000000000001'
const postId = '40000000-0000-0000-0000-000000000002'
const postService = { id: 'post-service', title: '帖子服务', action: { kind: 'internal_page', page: 'post', object_id: postId } }
const postUrl = `/pages/index/detail?school=${schoolId}&id=${postId}`

function setup(school = 'school') {
  const observers: { callback?: (result: { intersectionRatio: number }) => void; disconnect: ReturnType<typeof vi.fn> }[] = []
  const createIntersectionObserver = vi.fn((_component: unknown, _options: { nativeMode: true }) => {
    const observer = {
      callback: undefined as ((result: { intersectionRatio: number }) => void) | undefined,
      disconnect: vi.fn(),
      relativeToViewport() { return this },
      observe(_selector: string, callback: (result: { intersectionRatio: number }) => void) { this.callback = callback },
    }
    observers.push(observer)
    return observer
  })
  const metric = vi.fn().mockResolvedValue(undefined)
  const catalog = vi.fn(async (_school: string, query: { page: number }) => ({
    server_time: new Date().toISOString(), has_more: true,
    items: [{ id: `service-${query.page}`, title: `服务${query.page}`, icon: 'service' }],
  }))
  const navigateTo = vi.fn().mockResolvedValue(undefined), showToast = vi.fn(), recordInternalServiceClick = vi.fn()
  let scope = 'scope'
  vi.stubGlobal('uni', { pageScrollTo: vi.fn(), navigateTo, showToast, createIntersectionObserver })
  const screen = component(new URL('../src/pages/operations/features/operations/Services.vue', import.meta.url), {
    './api': { serviceApi: { catalog } },
    '../school-context/context': { schoolContext: { id: school }, scopeKey: () => scope, requireSchool: vi.fn().mockResolvedValue(true), onScopeChange: () => vi.fn() },
    '../../../../features/operations/ServiceIcon.vue': { default: defineComponent({ render: () => h('image') }) },
    '../../../../features/operations/service-navigation': { createServiceNavigation: () => ({ reset: vi.fn(), prefetch: vi.fn(), open: vi.fn() }) },
    '../../../../features/operations/ServiceNavigationPanel.vue': { default: defineComponent({ render: () => null }) },
    '../../../../shared/SearchControls.vue': { default: defineComponent({ render: () => null }) },
    './actions': { executeResourceAction: executeBannerAction },
    '../../shared/concurrency': concurrency,
    '../../shared/page-window': pageWindow,
    '../../shared/PageWindow.vue': { default: component(new URL('../src/shared/PageWindow.vue', import.meta.url), { './page-window': pageWindow }) },
    './policy': { uuid: () => 'cycle' },
    './service-metrics': { sendServiceEvent: metric, recordInternalServiceClick },
  })
  const mounted = mount(screen)
  return { mounted, catalog, metric, observers, createIntersectionObserver, navigateTo, showToast, recordInternalServiceClick, changeScope: () => { scope = 'another' } }
}

it('opens the scoped post from more services and guards invalid and stale cards', async () => {
  const { mounted, catalog, navigateTo, showToast, recordInternalServiceClick, changeScope } = setup(schoolId)
  catalog.mockResolvedValueOnce({ server_time: new Date().toISOString(), has_more: false, items: [
    { ...postService, icon: 'service' },
    { ...postService, id: 'invalid', title: '无效服务', icon: 'service', action: { kind: 'internal_page', page: 'post', object_id: '' } },
  ] })
  await mounted.exposed.value.show(); await settle()
  const valid = findAll(mounted.root, target => target.type === 'button' && target.props.id === 'service-post-service')[0]
  tap(valid)
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ url: postUrl })
  expect(recordInternalServiceClick).toHaveBeenCalledWith(schoolId, postService.id, expect.any(String), expect.any(Number), 'more_services', expect.any(String))
  tap(findAll(mounted.root, target => target.type === 'button' && target.props.id === 'service-invalid')[0])
  await settle()
  expect(showToast).toHaveBeenCalledWith({ title: '页面打开失败', icon: 'none' })
  changeScope()
  tap(valid)
  expect(navigateTo).toHaveBeenCalledTimes(1)
  mounted.unmount()
})

it('renders featured home cards in catalog order and opens the scoped post', async () => {
  const navigateTo = vi.fn().mockResolvedValue(undefined)
  const recordInternalServiceClick = vi.fn()
  vi.stubGlobal('uni', { navigateTo, createIntersectionObserver: () => ({ relativeToViewport() { return this }, observe: vi.fn(), disconnect: vi.fn() }) })
  const screen = component(new URL('../src/features/operations/HomeShortcuts.vue', import.meta.url), {
    './api': { serviceApi: { catalog: vi.fn().mockResolvedValue({ items: [], featured: [
      { ...postService, id: 'service-z', sort_order: 40 }, { ...postService, sort_order: 30 },
      { ...postService, id: 'service-a', sort_order: 20 }, { ...postService, id: 'fourth', sort_order: 10 },
    ] }) } },
    '../school-context/context': { schoolContext: { id: schoolId }, scopeKey: () => 'scope', onScopeChange: () => vi.fn() },
    '../identity/session': { session: { user: { id: 'user' } } },
    './ServiceIcon.vue': { default: defineComponent({ render: () => null }) },
    './ServiceNavigationPanel.vue': { default: defineComponent({ render: () => null }) },
    './service-navigation': { createServiceNavigation: () => ({ reset: vi.fn() }) },
    './banner-actions': { executeBannerAction },
    './policy': { uuid: () => 'cycle' },
    './service-metrics': { recordInternalServiceClick },
  })
  const mounted = mount(screen)
  await mounted.exposed.value.show(); await settle()
  const cards = findAll(mounted.root, target => target.type === 'button' && typeof target.props.id === 'string')
  expect(cards.map(card => card.props.id)).toEqual(['service-service-z', 'service-post-service', 'service-service-a'])
  tap(cards[1])
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ url: postUrl })
  expect(recordInternalServiceClick).toHaveBeenCalledWith(schoolId, postService.id, expect.any(String), expect.any(Number), 'home_shortcut', expect.any(String))
  mounted.unmount()
})

it('opens the scoped post from the service detail without waiting for metrics', async () => {
  const navigateTo = vi.fn().mockResolvedValue(undefined)
  const sendServiceEvent = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('uni', { navigateTo })
  const detail = vi.fn().mockResolvedValue(postService)
  const screen = component(new URL('../src/pages/operations/features/operations/ServiceInfo.vue', import.meta.url), {
    './api': { serviceApi: { detail } },
    '../school-context/context': { schoolContext: { id: schoolId }, scopeKey: () => 'scope', requireSchool: vi.fn().mockResolvedValue(true), onScopeChange: () => vi.fn() },
    '../media/files': { releaseImages: vi.fn() },
    './actions': { executeResourceAction: executeBannerAction },
    './service-actions': { executeServiceChannel: vi.fn() },
    './service-metrics': { sendServiceEvent },
    './policy': { uuid: () => 'event' },
    '../../../../features/operations/ServiceIcon.vue': { default: defineComponent({ render: () => null }) },
  })
  const mounted = mount(screen, { id: postService.id })
  await mounted.exposed.value.show(); await settle()
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '打开站内页面')[0])
  expect(detail).toHaveBeenCalledExactlyOnceWith(schoolId, postService.id)
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ url: postUrl })
  expect(sendServiceEvent).toHaveBeenLastCalledWith(schoolId, expect.objectContaining({ event_type: 'click', placement: 'service_detail' }))
  mounted.unmount()
})

it('keeps unexposed earlier-page observers live across appends and disconnects after one impression', async () => {
  const { mounted, metric, observers, createIntersectionObserver } = setup()
  await mounted.exposed.value.show(); await nextTick()
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(createIntersectionObserver.mock.calls.map(([, options]) => options)).toEqual([{ nativeMode: true }, { nativeMode: true }])
  observers[0].callback!({ intersectionRatio: 1 })
  observers[0].callback!({ intersectionRatio: 1 })
  expect(metric).toHaveBeenCalledExactlyOnceWith('school', expect.objectContaining({ resource_id: 'service-1', event_type: 'view' }))
  expect(observers[0].disconnect).toHaveBeenCalledOnce()
  mounted.unmount()
  expect(observers[1].disconnect).toHaveBeenCalledOnce()
})

it('replaces a full group, disconnects observers and rejects stale exposure callbacks', async () => {
  const { mounted, metric, observers, catalog, createIntersectionObserver } = setup()
  await mounted.exposed.value.show(); await nextTick()
  await mounted.exposed.value.loadMore()
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(createIntersectionObserver.mock.calls.every(([, options]) => options.nativeMode === true)).toBe(true)
  expect(findAll(mounted.root, target => target.type === 'image')).toHaveLength(3)
  expect(text(mounted.root)).toContain('下一组')
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(findAll(mounted.root, target => target.type === 'image')).toHaveLength(1)
  expect(text(mounted.root)).not.toContain('服务1')
  expect(observers[0].disconnect).toHaveBeenCalledOnce()
  observers[0].callback!({ intersectionRatio: 1 })
  expect(metric).not.toHaveBeenCalled()
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '上一组')[0])
  await settle()
  expect(catalog).toHaveBeenLastCalledWith('school', expect.objectContaining({ page: 1 }))
  expect(text(mounted.root)).toContain('服务1')
  mounted.unmount()
})

it('downloads the service QR only after a click with interactive priority', async () => {
  const imagePath = vi.fn().mockResolvedValue('/local-qr')
  const executeServiceChannel = vi.fn((_channel, _path, done) => done('qr_displayed'))
  const service = {
    id: 'service', title: '服务', subtitle: '', server_time: new Date().toISOString(),
    action: { kind: 'external', version_id: 'version' },
    destination: { key: 'qr_code', label: '查看二维码', action: { kind: 'qr_code', image_url: '/qr' } },
  }
  vi.stubGlobal('uni', { showToast: vi.fn() })
  const screen = component(new URL('../src/pages/operations/features/operations/ServiceInfo.vue', import.meta.url), {
    './api': { serviceApi: { detail: vi.fn().mockResolvedValue(service) } },
    '../school-context/context': { schoolContext: { id: 'school' }, scopeKey: () => 'scope', requireSchool: vi.fn().mockResolvedValue(true), onScopeChange: () => vi.fn() },
    '../media/files': { imagePath, releaseImages: vi.fn() },
    './actions': { executeResourceAction: vi.fn() },
    './service-actions': { executeServiceChannel },
    './service-metrics': { sendServiceEvent: vi.fn().mockResolvedValue(undefined), sendServiceOutcome: vi.fn() },
    './policy': { uuid: () => 'event' },
    '../../../../features/operations/ServiceIcon.vue': { default: defineComponent({ render: () => h('image') }) },
  })
  const mounted = mount(screen, { id: 'service' })
  await mounted.exposed.value.show(); await settle()
  expect(imagePath).not.toHaveBeenCalled()
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '查看二维码')[0])
  await settle()
  expect(imagePath).toHaveBeenCalledExactlyOnceWith('school', '/qr', expect.any(Object), undefined, 'interaction')
  expect(executeServiceChannel).toHaveBeenCalledWith(service.destination, '/local-qr', expect.any(Function))
  mounted.unmount()
})
