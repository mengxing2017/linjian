import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import * as concurrency from '../src/shared/concurrency'
import * as pageWindow from '../src/shared/page-window'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

async function settle() {
  for (let index = 0; index < 16; index++) await Promise.resolve()
  await nextTick()
}

function setup() {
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
  vi.stubGlobal('uni', { pageScrollTo: vi.fn(), navigateTo: vi.fn(), createIntersectionObserver })
  const screen = component(new URL('../src/pages/operations/features/operations/Services.vue', import.meta.url), {
    './api': { serviceApi: { catalog } },
    '../school-context/context': { schoolContext: { id: 'school' }, scopeKey: () => 'scope', requireSchool: vi.fn().mockResolvedValue(true), onScopeChange: () => vi.fn() },
    '../../../../features/operations/ServiceIcon.vue': { default: defineComponent({ render: () => h('image') }) },
    '../../../../features/operations/service-navigation': { createServiceNavigation: () => ({ reset: vi.fn(), prefetch: vi.fn(), open: vi.fn() }) },
    '../../../../features/operations/ServiceNavigationPanel.vue': { default: defineComponent({ render: () => null }) },
    '../../../../shared/SearchControls.vue': { default: defineComponent({ render: () => null }) },
    './actions': { executeResourceAction: vi.fn() },
    '../../shared/concurrency': concurrency,
    '../../shared/page-window': pageWindow,
    '../../shared/PageWindow.vue': { default: component(new URL('../src/shared/PageWindow.vue', import.meta.url), { './page-window': pageWindow }) },
    './policy': { uuid: () => 'cycle' },
    './service-metrics': { sendServiceEvent: metric },
  })
  const mounted = mount(screen)
  return { mounted, catalog, metric, observers, createIntersectionObserver }
}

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
