import { afterEach, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('crops only opt-in composer thumbnails without changing default thumbnail rendering', async () => {
  const form = setup()
  const view = mount(form.image, { school: 'school', source: '/asset', thumbnail: true })
  await Promise.resolve(); await nextTick(); await Promise.resolve(); await nextTick()
  const image = () => findAll(view.root, node => node.type === 'image')[0]
  expect(image().props.mode).toBe('aspectFit')
  view.props.crop = true; await nextTick()
  expect(image().props.mode).toBe('aspectFill')
  view.unmount()
})

function setup() {
  const callbacks = new Set<() => void>()
  const imagePath = vi.fn().mockResolvedValue('/private/image')
  const clearScope = vi.fn(() => callbacks.forEach((callback) => callback()))
  const previewImage = vi.fn()
  const releaseImages = vi.fn()
  let hide = () => {}, show = () => {}
  vi.stubGlobal('uni', { previewImage })
  const image = component(new URL('../src/features/media/PrivateImage.vue', import.meta.url), {
    '@dcloudio/uni-app': {
      onHide: (callback: () => void) => { hide = callback },
      onShow: (callback: () => void) => { show = callback },
    },
    './files': { imagePath, releaseImages, invalidateImage: vi.fn() },
    '../school-context/context': {
      onScopeChange: (callback: () => void) => {
        callbacks.add(callback)
        return () => callbacks.delete(callback)
      },
      clearScope,
    },
  })
  return { image, imagePath, callbacks, clearScope, previewImage, releaseImages, hide: () => hide(), show: () => show() }
}

async function settle() {
  await Promise.resolve()
  await nextTick()
}

it('keeps detail widthFix by default, uses a bounded feed variant and stops preview taps from opening a post', async () => {
  const { image, previewImage, imagePath } = setup()
  const open = vi.fn()
  const mounted = mount({
    render: () =>
      h('view', { onTap: open }, [
        h(image, { school: 'school', source: 'portrait', variant: 'feed' }),
      ]),
  })
  await settle()
  const rendered = findAll(mounted.root, (target) => target.type === 'image')[0]
  expect(rendered.props.mode).toBe('aspectFill')
  expect(rendered.props.class).toContain('feed-image')
  expect(imagePath).toHaveBeenCalledWith('school', 'portrait', expect.any(Object), 'feed')
  tap(rendered)
  await settle()
  expect(imagePath).toHaveBeenLastCalledWith('school', 'portrait', expect.any(Object), undefined, 'interaction')
  expect(previewImage).toHaveBeenCalledWith({ urls: ['/private/image'], current: '/private/image' })
  expect(open).not.toHaveBeenCalled()
  mounted.unmount()
  const detail = mount(image, { school: 'school', source: 'portrait' })
  await settle()
  expect(findAll(detail.root, (target) => target.type === 'image')[0].props.mode).toBe('widthFix')
  detail.unmount()
})

it('opens the current original first and offers the full group explicitly without prefetching originals', async () => {
  const { image, imagePath, previewImage } = setup()
  imagePath.mockImplementation(async (_school, source, _owner, variant) => `/private/${source}-${variant ?? 'original'}`)
  const mounted = mount(image, { school: 'school', source: 'second', sources: ['first', 'second'], variant: 'feed', gallery: true })
  await settle()
  expect(imagePath).toHaveBeenCalledOnce()
  tap(findAll(mounted.root, target => target.type === 'image')[0])
  await settle()
  expect(previewImage).toHaveBeenCalledWith({ urls: ['/private/second-original'], current: '/private/second-original' })
  expect(imagePath).toHaveBeenCalledTimes(2)
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '查看组图')[0])
  await settle(); await settle()
  expect(previewImage).toHaveBeenCalledWith({ urls: ['/private/first-original', '/private/second-original'], current: '/private/second-original' })
  mounted.unmount()
})

it('uses a bounded contain slot for upload previews through loading, errors and retry', async () => {
  const { image, imagePath, previewImage } = setup()
  imagePath.mockRejectedValueOnce(new Error('offline'))
  const mounted = mount(image, { school: 'school', source: 'portrait', thumbnail: true })
  const slot = () => findAll(mounted.root, target => String(target.props.class).includes('upload-image-slot'))[0]
  expect(slot()).toBeTruthy()
  await settle()
  expect(text(mounted.root)).toContain('图片加载失败')
  expect(slot()).toBeTruthy()
  tap(findAll(mounted.root, target => target.props.role === 'button')[0])
  await settle()
  const rendered = findAll(mounted.root, target => target.type === 'image')[0]
  expect(rendered.props.mode).toBe('aspectFit')
  expect(slot()).toBeTruthy()
  tap(rendered)
  await settle()
  expect(previewImage).toHaveBeenCalledWith({ urls: ['/private/image'], current: '/private/image' })
  mounted.unmount()
})

it('does not open a late preview on another page and reloads when the page returns', async () => {
  const { image, imagePath, previewImage, hide, show } = setup()
  const mounted = mount(image, { school: 'school', source: 'image', variant: 'feed' })
  await settle()
  let finish!: (path: string) => void
  imagePath.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve }))
  tap(findAll(mounted.root, target => target.type === 'image')[0])
  hide()
  finish('/late-original')
  await settle()
  expect(previewImage).not.toHaveBeenCalled()
  show()
  await settle()
  expect(imagePath).toHaveBeenCalledTimes(3)
  expect(findAll(mounted.root, target => target.type === 'image')[0].props.src).toBe('/private/image')
  mounted.unmount()
})

it('retains the file lease when native image preview hides the page', async () => {
  const { image, previewImage, releaseImages, hide, show } = setup()
  const mounted = mount(image, { school: 'school', source: 'image', variant: 'feed' })
  await settle()
  const releases = releaseImages.mock.calls.length
  previewImage.mockImplementation(() => { hide(); return Promise.resolve() })
  tap(findAll(mounted.root, node => node.type === 'image')[0])
  await settle()
  expect(releaseImages).toHaveBeenCalledTimes(releases)
  show(); await settle()
  expect(releaseImages.mock.calls.length).toBeGreaterThan(releases)
  mounted.unmount()
})

it('uses the feed slot during load and failure, retries download/decode failures, and cleans up on unmount', async () => {
  const { image, imagePath, callbacks } = setup()
  imagePath.mockRejectedValueOnce(new Error('offline'))
  const mounted = mount(image, { school: 'school', source: 'portrait', variant: 'feed' })
  expect(
    findAll(mounted.root, (target) => String(target.props.class).includes('feed-placeholder')),
  ).toHaveLength(1)
  await settle()
  expect(text(mounted.root)).toContain('图片加载失败')
  tap(findAll(mounted.root, (target) => target.props.role === 'button')[0])
  await settle()
  const rendered = findAll(mounted.root, (target) => target.type === 'image')[0]
  ;(rendered.props.onError as () => void)()
  await nextTick()
  expect(
    findAll(mounted.root, (target) => String(target.props.class).includes('feed-placeholder')),
  ).toHaveLength(1)
  tap(findAll(mounted.root, (target) => target.props.role === 'button')[0])
  await settle()
  expect(imagePath).toHaveBeenCalledTimes(3)
  expect(findAll(mounted.root, (target) => target.type === 'image')).toHaveLength(1)
  mounted.unmount()
  expect(callbacks.size).toBe(0)
})

it('ignores stale image successes and security errors after switching schools', async () => {
  const { image, imagePath, callbacks, clearScope } = setup()
  let reject!: (cause: unknown) => void
  imagePath.mockReturnValueOnce(
    new Promise((_resolve, fail) => {
      reject = fail
    }),
  )
  const mounted = mount(image, { school: 'first', source: 'old', variant: 'feed' })
  callbacks.forEach((callback) => callback())
  mounted.props.school = 'second'
  mounted.props.source = 'fresh'
  await settle()
  reject({ status: 403 })
  await settle()
  expect(clearScope).not.toHaveBeenCalled()
  expect(findAll(mounted.root, (target) => target.type === 'image')[0].props.src).toBe(
    '/private/image',
  )
  let resolve!: (path: string) => void
  imagePath.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done
    }),
  )
  mounted.props.source = 'late'
  await nextTick()
  callbacks.forEach((callback) => callback())
  resolve('/wrong-school')
  await settle()
  expect(findAll(mounted.root, (target) => target.type === 'image')).toHaveLength(0)
  mounted.unmount()
})

it('keeps the current school context on an individual image permission failure', async () => {
  const { image, imagePath, clearScope } = setup()
  imagePath.mockRejectedValueOnce({ status: 403 })
  const mounted = mount(image, { school: 'school', source: 'forbidden', variant: 'feed' })
  await settle()
  expect(clearScope).not.toHaveBeenCalled()
  expect(findAll(mounted.root, (target) => target.type === 'image')).toHaveLength(0)
  mounted.unmount()
})

it('defers private feed downloads until near the viewport and disconnects the visibility observer', async () => {
  const { image, imagePath } = setup()
  const observe = vi.fn(), disconnect = vi.fn()
  const observer = { relativeToViewport: vi.fn(() => observer), observe, disconnect }
  Object.assign(uni, { createIntersectionObserver: vi.fn(() => observer) })
  const mounted = mount(image, { school: 'school', source: 'offscreen', variant: 'feed' })
  await settle()
  expect(imagePath).not.toHaveBeenCalled()
  const visible = observe.mock.calls[0][1] as (value: { intersectionRatio: number }) => void
  visible({ intersectionRatio: 0 })
  expect(imagePath).not.toHaveBeenCalled()
  visible({ intersectionRatio: 1 })
  await settle()
  expect(imagePath).toHaveBeenCalledOnce()
  expect(disconnect).toHaveBeenCalledOnce()
  visible({ intersectionRatio: 1 })
  expect(imagePath).toHaveBeenCalledOnce()
  mounted.unmount()
})
