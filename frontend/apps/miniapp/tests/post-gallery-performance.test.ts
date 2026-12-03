import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { component, findAll, mount } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
function setup(feed = true) {
  const hide: (() => void)[] = [], show: (() => void)[] = []
  const observers: { callback?: (result: { intersectionRatio: number }) => void; disconnect: ReturnType<typeof vi.fn> }[] = []
  vi.stubGlobal('uni', { createIntersectionObserver: vi.fn(() => {
    const observer = {
      callback: undefined as ((result: { intersectionRatio: number }) => void) | undefined,
      relativeToViewport: () => observer,
      observe: (_selector: string, callback: (result: { intersectionRatio: number }) => void) => { observer.callback = callback },
      disconnect: vi.fn(),
    }
    observers.push(observer)
    return observer
  }) })
  const created = vi.fn()
  const gallery = component(new URL('../src/features/media/PostGallery.vue', import.meta.url), {
    '@dcloudio/uni-app': { onHide: (callback: () => void) => hide.push(callback), onShow: (callback: () => void) => show.push(callback) },
    './PrivateImage.vue': { default: defineComponent({ setup: () => { created(); return () => h('view', { class: 'private-image' }) } }) },
  })
  const mounted = mount(gallery, { school: 'school', sources: ['1', '2', '3'], feed })
  return { mounted, observers, created, hide: () => hide.forEach(callback => callback()), show: () => show.forEach(callback => callback()) }
}
it('mounts no private image components offscreen and preserves all image slots', async () => {
  const state = setup()
  expect(state.created).not.toHaveBeenCalled()
  expect(findAll(state.mounted.root, node => node.props.class === 'gallery-placeholder')).toHaveLength(3)
  state.observers[0].callback?.({ intersectionRatio: 0 })
  await nextTick()
  expect(state.created).not.toHaveBeenCalled()
  state.observers[0].callback?.({ intersectionRatio: 1 })
  await nextTick()
  expect(state.created).toHaveBeenCalledTimes(3)
  expect(state.observers[0].disconnect).not.toHaveBeenCalled()
  state.observers[0].callback?.({ intersectionRatio: 0 })
  await nextTick()
  expect(findAll(state.mounted.root, node => node.props.class === 'private-image')).toHaveLength(0)
  state.observers[0].callback?.({ intersectionRatio: 1 })
  await nextTick()
  expect(state.created).toHaveBeenCalledTimes(6)
  state.mounted.unmount()
})
it('rejects hidden, stale-school and unmounted visibility callbacks', async () => {
  const state = setup()
  state.hide()
  state.observers[0].callback?.({ intersectionRatio: 1 })
  await nextTick()
  expect(state.created).not.toHaveBeenCalled()
  state.show()
  state.mounted.props.school = 'other-school'
  await nextTick()
  state.observers[1].callback?.({ intersectionRatio: 1 })
  await nextTick()
  expect(state.created).not.toHaveBeenCalled()
  state.mounted.unmount()
  state.observers[2].callback?.({ intersectionRatio: 1 })
  await nextTick()
  expect(state.created).not.toHaveBeenCalled()
})
it('renders detail galleries immediately and falls back when observers are unsupported', async () => {
  const detail = setup(false)
  expect(detail.created).toHaveBeenCalledTimes(3)
  expect(detail.observers).toHaveLength(0)
  detail.mounted.unmount()
  const state = setup()
  Object.assign(uni, { createIntersectionObserver: undefined })
  state.hide(); state.show()
  await nextTick()
  expect(state.created).toHaveBeenCalledTimes(3)
  state.mounted.unmount()
})

it('keeps mounted images during native preview hide so their preview ownership can survive', async () => {
  const state = setup()
  state.observers[0].callback?.({ intersectionRatio: 1 })
  await nextTick()
  state.hide(); await nextTick()
  expect(findAll(state.mounted.root, node => node.props.class === 'private-image')).toHaveLength(3)
  state.observers[0].callback?.({ intersectionRatio: 0 }); await nextTick()
  expect(findAll(state.mounted.root, node => node.props.class === 'private-image')).toHaveLength(3)
  state.mounted.unmount()
})
