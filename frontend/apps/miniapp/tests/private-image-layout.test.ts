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
  const previewImage = vi.fn(), showToast = vi.fn()
  const releaseImages = vi.fn()
  const retainImage = vi.fn().mockReturnValue(true), invalidateImage = vi.fn()
  let hide = () => {}, show = () => {}
  vi.stubGlobal('uni', { previewImage, showToast })
  const image = component(new URL('../src/features/media/PrivateImage.vue', import.meta.url), {
    '@dcloudio/uni-app': {
      onHide: (callback: () => void) => { hide = callback },
      onShow: (callback: () => void) => { show = callback },
    },
    './files': { imagePath, releaseImages, invalidateImage, retainImage },
    '../school-context/context': {
      onScopeChange: (callback: () => void) => {
        callbacks.add(callback)
        return () => callbacks.delete(callback)
      },
      clearScope,
    },
  })
  return { image, imagePath, callbacks, clearScope, previewImage, showToast, releaseImages, retainImage, invalidateImage, hide: () => hide(), show: () => show() }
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

it('opens the full gallery from the tapped image without overlays or prefetching originals', async () => {
  const { image, imagePath, previewImage } = setup()
  imagePath.mockImplementation(async (_school, source, _owner, variant) => `/private/${source}-${variant ?? 'original'}`)
  const mounted = mount(image, { school: 'school', source: 'second', sources: ['first', 'second'], variant: 'feed', gallery: true })
  await settle()
  expect(imagePath).toHaveBeenCalledOnce()
  expect(findAll(mounted.root, target => target.type === 'button')).toHaveLength(0)
  expect(findAll(mounted.root, target => target.type === 'image')[0].props['aria-label']).toBe('查看第 2 张图片，共 2 张')
  tap(findAll(mounted.root, target => target.type === 'image')[0])
  await settle(); await settle()
  expect(previewImage).toHaveBeenCalledWith({ urls: ['/private/first-original', '/private/second-original'], current: '/private/second-original' })
  expect(previewImage).toHaveBeenCalledOnce()
  expect(imagePath).toHaveBeenCalledTimes(3)
  mounted.unmount()
})

it('falls back to the current original if another gallery image fails', async () => {
  const { image, imagePath, previewImage, showToast } = setup()
  const mounted = mount(image, { school: 'school', source: 'second', sources: ['first', 'second'], gallery: true })
  await settle()
  imagePath.mockImplementation(async (_school, source) => {
    if (source === 'first') throw new Error('unavailable')
    return '/second-original'
  })
  tap(findAll(mounted.root, target => target.type === 'image')[0])
  await settle(); await settle()
  expect(previewImage).toHaveBeenCalledExactlyOnceWith({ urls: ['/second-original'], current: '/second-original' })
  expect(showToast).toHaveBeenCalledWith({ title: '部分图片暂不可用，已打开当前图片', icon: 'none' })
  mounted.unmount()
})

it('reports current-original failure without opening an invalid gallery', async () => {
  const { image, imagePath, previewImage, showToast } = setup()
  const mounted = mount(image, { school: 'school', source: 'second', sources: ['first', 'second'], gallery: true })
  await settle()
  imagePath.mockRejectedValue(new Error('unavailable'))
  tap(findAll(mounted.root, target => target.type === 'image')[0])
  await settle(); await settle()
  expect(previewImage).not.toHaveBeenCalled()
  expect(showToast).toHaveBeenCalledWith({ title: '高清图加载失败，请重试', icon: 'none' })
  mounted.unmount()
})

it.each(['hide', 'unmount', 'scope', 'school', 'sources'])('ignores late group previews after %s and prevents duplicate taps', async change => {
  const { image, imagePath, previewImage, showToast, hide, callbacks } = setup()
  const mounted = mount(image, { school: 'school', source: 'second', sources: ['first', 'second'], gallery: true })
  await settle()
  let finish!: (path: string) => void
  imagePath.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve }))
  const rendered = findAll(mounted.root, target => target.type === 'image')[0]
  tap(rendered); tap(rendered)
  expect(imagePath).toHaveBeenCalledTimes(3)
  if (change === 'hide') hide()
  else if (change === 'unmount') mounted.unmount()
  else if (change === 'scope') callbacks.forEach(callback => callback())
  else if (change === 'school') mounted.props.school = 'other-school'
  else mounted.props.sources = ['second', 'third']
  await nextTick()
  finish('/second-original')
  await settle(); await settle()
  expect(previewImage).not.toHaveBeenCalled()
  expect(showToast).not.toHaveBeenCalled()
  if (change !== 'unmount') mounted.unmount()
})

it('keeps upload thumbnails single-image even if a sources array is supplied', async () => {
  const { image, imagePath, previewImage } = setup()
  const mounted = mount(image, { school: 'school', source: 'second', sources: ['first', 'second'], gallery: true, thumbnail: true })
  await settle()
  tap(findAll(mounted.root, target => target.type === 'image')[0])
  await settle()
  expect(previewImage).toHaveBeenCalledWith({ urls: ['/private/image'], current: '/private/image' })
  expect(imagePath).toHaveBeenCalledTimes(2)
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

it('does not open a late preview on another page and retains the image when the page returns', async () => {
  const { image, imagePath, previewImage, hide, show } = setup()
  const mounted = mount(image, { school: 'school', source: 'image', variant: 'feed' })
  await settle()
  let finish!: (path: string) => void
  imagePath.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve }))
  const rendered = findAll(mounted.root, target => target.type === 'image')[0]
  tap(rendered)
  hide()
  finish('/late-original')
  await settle()
  expect(previewImage).not.toHaveBeenCalled()
  show()
  await settle()
  expect(imagePath).toHaveBeenCalledTimes(2)
  expect(findAll(mounted.root, target => target.type === 'image')[0]).toBe(rendered)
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
  imagePath.mockRejectedValueOnce(new Error('invalid file'))
  failImage(rendered)
  await settle()
  expect(
    findAll(mounted.root, (target) => String(target.props.class).includes('feed-placeholder')),
  ).toHaveLength(1)
  tap(findAll(mounted.root, (target) => target.props.role === 'button')[0])
  await settle()
  expect(imagePath).toHaveBeenCalledTimes(4)
  expect(findAll(mounted.root, (target) => target.type === 'image')).toHaveLength(1)
  mounted.unmount()
  expect(callbacks.size).toBe(0)
})

function failImage(rendered: { props: Record<string, unknown> }) {
  ;(rendered.props.onError as (event: unknown) => void)({ currentTarget: { dataset: { attempt: rendered.props['data-attempt'] } } })
}

it('keeps the displayed node when the preview list changes and reloads only an evicted file', async () => {
  const { image, imagePath, retainImage, invalidateImage, hide, show } = setup()
  const mounted = mount(image, { school: 'school', source: 'first', sources: ['first', 'second'], gallery: true })
  await settle()
  const displayed = () => findAll(mounted.root, target => target.type === 'image')[0]
  const initial = displayed()
  mounted.props.sources = ['third', 'first']
  await nextTick()
  expect(displayed()).toBe(initial)
  expect(displayed().props['aria-label']).toContain('第 2 张')
  expect(imagePath).toHaveBeenCalledTimes(1)
  retainImage.mockReturnValueOnce(false)
  imagePath.mockResolvedValueOnce('/recovered/image')
  hide(); show(); await settle()
  expect(displayed().props.src).toBe('/recovered/image')
  failImage(initial)
  expect(invalidateImage).not.toHaveBeenCalled()
  expect(imagePath).toHaveBeenCalledTimes(2)
  mounted.unmount()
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
