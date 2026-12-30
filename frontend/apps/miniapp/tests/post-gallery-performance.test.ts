import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
function setup(feed = true, sources = ['1', '2', '3']) {
  const hide: (() => void)[] = [], show: (() => void)[] = []
  const observers: { callback?: (result: { intersectionRatio: number }) => void; disconnect: ReturnType<typeof vi.fn> }[] = []
  const createIntersectionObserver = vi.fn((_component: unknown, _options: { nativeMode: true }) => {
    const observer = {
      callback: undefined as ((result: { intersectionRatio: number }) => void) | undefined,
      relativeToViewport: () => observer,
      observe: (_selector: string, callback: (result: { intersectionRatio: number }) => void) => { observer.callback = callback },
      disconnect: vi.fn(),
    }
    observers.push(observer)
    return observer
  })
  vi.stubGlobal('uni', { createIntersectionObserver })
  const created = vi.fn()
  const imagePath = vi.fn().mockResolvedValue('/original'), releaseImages = vi.fn()
  const gallery = component(new URL('../src/features/media/PostGallery.vue', import.meta.url), {
    '@dcloudio/uni-app': { onHide: (callback: () => void) => hide.push(callback), onShow: (callback: () => void) => show.push(callback) },
    './files': { imagePath, releaseImages, retainImage: () => true, invalidateImage: vi.fn() },
    '../school-context/context': { scopeKey: () => 'scope', onScopeChange: () => () => {} },
    './PrivateImage.vue': { default: defineComponent({ props: ['wide', 'source'], emits: ['galleryPreview'], setup(props, { emit }) {
      created(); return () => h('view', { class: 'private-image', 'data-wide': props.wide, onTap: () => emit('galleryPreview', props.source, `/${props.source}-thumb`) })
    } }) },
  })
  const mounted = mount(gallery, { school: 'school', sources, feed })
  return { mounted, observers, created, createIntersectionObserver, imagePath, releaseImages, hide: () => hide.forEach(callback => callback()), show: () => show.forEach(callback => callback()) }
}
it('opens the tapped thumbnail immediately and only requests the next original on navigation', async () => {
  const state = setup(false)
  let resolve!: (path: string) => void
  state.imagePath.mockReturnValueOnce(new Promise<string>(done => { resolve = done }))
  const root = state.mounted.root
  tap(findAll(root, node => node.props.class === 'private-image')[1])
  await nextTick()
  expect(findAll(root, node => node.type === 'image')[0].props.src).toBe('/2-thumb')
  expect(state.imagePath).toHaveBeenCalledExactlyOnceWith('school', '2', expect.any(Object), undefined, 'interaction')
  const lease = state.imagePath.mock.calls[0][2]
  tap(findAll(root, node => node.type === 'button' && text(node) === '下一张')[0])
  await nextTick()
  expect(state.releaseImages).toHaveBeenCalledWith(lease)
  expect(state.imagePath.mock.calls.map(call => call[1])).toEqual(['2', '3'])
  resolve('/obsolete')
  await nextTick()
  expect(findAll(root, node => node.type === 'image')[0].props.src).toBe('/original')
  state.mounted.unmount()
})
it('uses two wide slots before and after visibility without changing detail galleries', async () => {
  const state = setup(true, ['1', '2'])
  expect(findAll(state.mounted.root, node => String(node.props.class).includes('post-gallery wide'))).toHaveLength(1)
  expect(findAll(state.mounted.root, node => node.props.class === 'gallery-placeholder')).toHaveLength(2)
  state.observers[0].callback?.({ intersectionRatio: 1 })
  await nextTick()
  expect(findAll(state.mounted.root, node => node.props['data-wide'] === true)).toHaveLength(2)
  state.mounted.unmount()
  const detail = setup(false, ['1', '2'])
  expect(findAll(detail.mounted.root, node => node.props['data-wide'] === false)).toHaveLength(2)
  detail.mounted.unmount()
})
it('mounts no private image components offscreen and preserves all image slots', async () => {
  const state = setup()
  expect(state.createIntersectionObserver).toHaveBeenCalledWith(expect.anything(), { nativeMode: true })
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

it('does not re-observe equal arrays and keeps unchanged slots on reorder and replacement', async () => {
  const state = setup()
  const images = () => findAll(state.mounted.root, node => node.props.class === 'private-image')
  state.observers[0].callback?.({ intersectionRatio: 1 })
  await nextTick()
  const initial = images()
  state.mounted.props.sources = ['1', '2', '3']
  await nextTick()
  expect(images()[0]).toBe(initial[0])
  state.mounted.props.sources = ['3', '1', '4']
  await nextTick()
  expect(images()[0]).toBe(initial[2])
  expect(images()[1]).toBe(initial[0])
  expect(state.created).toHaveBeenCalledTimes(4)
  expect(state.createIntersectionObserver).toHaveBeenCalledTimes(1)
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
