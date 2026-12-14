import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { uploadBatch } from '../src/features/media/upload-batch'
import { component, findAll, mount, tap, text } from './support/vue-component'

const blank = defineComponent({ setup: () => () => h('view') })
const mounted: Array<ReturnType<typeof mount>> = []
beforeEach(() => vi.stubGlobal('document', { activeElement: null }))
afterEach(() => { mounted.splice(0).forEach(view => view.unmount()); vi.unstubAllGlobals() })
async function settle() {
  for (let index = 0; index < 20; index++) await Promise.resolve()
  await nextTick()
}
function setup(purpose = 'feedback_evidence', composer = false) {
  let scope = 'first', sequence = 0
  const hidden: Array<() => void> = [], listeners = new Set<() => void>()
  const uploadImage = vi.fn().mockResolvedValue({ id: 'asset', url: '/media/asset' })
  const chooseImage = vi.fn().mockResolvedValue({ tempFilePaths: ['/source'] })
  const preparation = { prepare: vi.fn(async (item: { path: string }) => item.path), release: vi.fn(), clear: vi.fn() }
  const onBusy = vi.fn(), onPending = vi.fn()
  const showActionSheet = vi.fn().mockResolvedValue({ tapIndex: 0 })
  vi.stubGlobal('uni', { chooseImage, showActionSheet })
  const screen = component(new URL('../src/features/media/ImageUploads.vue', import.meta.url), {
    '../../shared/AppIcon.vue': { default: blank }, './PrivateImage.vue': { default: blank },
    './files': { uploadImage }, './api': { mediaApi: { source: vi.fn() }, uploadKey: () => `key-${++sequence}` },
    './post-image': { createPostImagePreparation: () => preparation }, './upload-batch': { uploadBatch },
    '../../shared/use-page': { handlePageError: (failure: Error) => failure.message },
    '@dcloudio/uni-app': { onHide: (callback: () => void) => hidden.push(callback) },
    '../school-context/context': {
      schoolContext: { id: 'school' }, requireSchool: async () => true, scopeKey: () => scope,
      onScopeChange: (callback: () => void) => { listeners.add(callback); return () => listeners.delete(callback) },
    },
  })
  const view = mount(screen, {
    modelValue: [], purpose, composer, onBusy, onPending,
    'onUpdate:modelValue': (value: string[]) => { view.props.modelValue = value },
  })
  mounted.push(view)
  const button = (label: string) => findAll(view.root, item => item.type === 'button' && text(item).includes(label))[0]
  return {
    view, uploadImage, chooseImage, showActionSheet, preparation, onBusy, onPending, button,
    hide: () => hidden.forEach(callback => callback()),
    changeScope: () => { scope = 'second'; listeners.forEach(callback => callback()) },
  }
}

it('continues selecting feedback images across the system picker hide event without client recompression', async () => {
  const form = setup()
  let choose!: (value: unknown) => void
  form.chooseImage.mockImplementationOnce(() => new Promise(resolve => { choose = resolve }))
  tap(form.button('选择图片')); await settle()
  form.hide()
  choose({ tempFilePaths: ['/source'] }); await settle()
  expect(form.uploadImage).toHaveBeenCalledExactlyOnceWith('school', '/source', 'feedback_evidence', 'key-1', expect.any(Function))
  expect(form.view.props.modelValue).toEqual(['/media/asset'])
  expect(form.preparation.prepare).not.toHaveBeenCalled()
  expect(text(form.view.root)).toContain('不超过 1 MiB')
  expect(form.onBusy).toHaveBeenLastCalledWith(false)
})

it('retains failed feedback files and retries the same upload key', async () => {
  const form = setup()
  form.uploadImage.mockRejectedValueOnce(new Error('存储失败'))
  tap(form.button('选择图片')); await settle()
  expect(text(form.view.root)).toContain('存储失败')
  expect(form.onPending).toHaveBeenLastCalledWith(1)
  tap(form.button('重试此图片')); await settle()
  expect(form.uploadImage.mock.calls.map(call => call[3])).toEqual(['key-1', 'key-1'])
  expect(form.view.props.modelValue).toEqual(['/media/asset'])
  expect(form.onPending).toHaveBeenLastCalledWith(0)
})

it('offers feedback thumbnails with retry, removal and ordering controls', async () => {
  const form = setup()
  form.view.props.feedback = true
  form.uploadImage.mockRejectedValueOnce(new Error('上传失败'))
  await settle()
  tap(form.button('添加截图')); await settle()
  expect(form.onPending).toHaveBeenLastCalledWith(1)
  tap(form.button('上传失败')); await settle()
  expect(form.showActionSheet).toHaveBeenCalledWith({ itemList: ['重试图片', '移除图片'] })
  expect(form.view.props.modelValue).toEqual(['/media/asset'])
  form.view.props.modelValue = ['/media/first', '/media/second']
  await settle()
  const move = findAll(form.view.root, node => node.props['aria-label'] === '前移截图 2')[0]
  tap(move); await settle()
  expect(form.view.props.modelValue).toEqual(['/media/second', '/media/first'])
  const remove = findAll(form.view.root, node => node.props['aria-label'] === '移除截图 1')[0]
  tap(remove); await settle()
  expect(form.view.props.modelValue).toEqual(['/media/first'])
})

it('retries only failed files in a partial batch and permits removing the remaining failures', async () => {
  const form = setup()
  form.chooseImage.mockResolvedValueOnce({ tempFilePaths: ['/first', '/second'] })
  form.uploadImage.mockResolvedValueOnce({ id: 'first', url: '/media/first' }).mockRejectedValueOnce(new Error('第二张失败'))
  tap(form.button('选择图片')); await settle()
  expect(form.view.props.modelValue).toEqual(['/media/first'])
  expect(text(form.view.root)).toContain('本次已上传 1 张，失败 1 张')
  expect(form.onPending).toHaveBeenLastCalledWith(1)
  form.uploadImage.mockRejectedValueOnce(new Error('仍然失败'))
  tap(form.button('重试此图片')); await settle()
  expect(form.uploadImage.mock.calls.map(call => [call[1], call[3]])).toEqual([
    ['/first', 'key-1'], ['/second', 'key-2'], ['/second', 'key-2'],
  ])
  tap(form.button('移除失败项')); await settle()
  expect(form.onPending).toHaveBeenLastCalledWith(0)
  expect(form.view.props.modelValue).toEqual(['/media/first'])
})

it('shows interrupted uploads, restores controls and ignores late results while retaining the key', async () => {
  const form = setup()
  let complete!: (value: unknown) => void
  form.uploadImage.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  tap(form.button('选择图片')); await settle()
  expect(text(form.view.root)).toContain('正在上传并处理')
  form.hide(); await settle()
  expect(text(form.view.root)).toContain('上传已中断')
  expect(form.onBusy).toHaveBeenLastCalledWith(false)
  expect(form.onPending).toHaveBeenLastCalledWith(1)
  tap(form.button('重试此图片')); await settle()
  complete({ id: 'late', url: '/media/late' }); await settle()
  expect(form.uploadImage.mock.calls.map(call => call[3])).toEqual(['key-1', 'key-1'])
  expect(form.view.props.modelValue).toEqual(['/media/asset'])
})

it.each(['scope', 'unmount'])('does not upload a late picker result after %s', async action => {
  const form = setup()
  let choose!: (value: unknown) => void
  form.chooseImage.mockImplementationOnce(() => new Promise(resolve => { choose = resolve }))
  tap(form.button('选择图片')); await settle()
  if (action === 'scope') form.changeScope()
  else form.view.unmount()
  choose({ tempFilePaths: ['/source'] }); await settle()
  expect(form.uploadImage).not.toHaveBeenCalled()
})

it.each(['scope', 'unmount'])('discards a late upload response after %s', async action => {
  const form = setup()
  let complete!: (value: unknown) => void
  form.uploadImage.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  tap(form.button('选择图片')); await settle()
  if (action === 'scope') form.changeScope()
  else form.view.unmount()
  complete({ id: 'late', url: '/media/late' }); await settle()
  expect(form.view.props.modelValue).toEqual([])
  expect(form.onBusy).toHaveBeenLastCalledWith(false)
  expect(form.onPending).toHaveBeenLastCalledWith(0)
})

it('treats picker cancellation as normal and displays other picker errors', async () => {
  const form = setup()
  form.chooseImage.mockRejectedValueOnce({ errMsg: 'chooseImage:fail cancel' })
  tap(form.button('选择图片')); await settle()
  expect(text(form.view.root)).not.toContain('失败')
  form.chooseImage.mockRejectedValueOnce(new Error('相册不可用'))
  tap(form.button('选择图片')); await settle()
  expect(text(form.view.root)).toContain('相册不可用')
  expect(form.uploadImage).not.toHaveBeenCalled()
})

it('preserves post image preparation across a retry and prevents disabled uploads', async () => {
  const form = setup('post_image')
  form.view.props.disabled = true; await settle()
  tap(form.button('选择图片')); await settle()
  expect(form.chooseImage).not.toHaveBeenCalled()
  form.view.props.disabled = false; await settle()
  tap(form.button('选择图片')); await settle()
  expect(form.preparation.prepare).toHaveBeenCalled()
  expect(form.uploadImage).toHaveBeenCalledWith('school', '/source', 'post_image', 'key-1', expect.any(Function))
})

it('provides a single external picker with corner deletion in composer mode', async () => {
  const form = setup('post_image', true)
  expect(form.button('选择图片')).toBeUndefined()
  expect(text(form.view.root)).not.toContain('MiB')
  expect(form.view.exposed.value.canChoose).toBe(true)
  form.view.exposed.value.choose(); await settle()
  expect(form.chooseImage).toHaveBeenCalledOnce()
  expect(form.view.exposed.value.count).toBe(1)
  expect(form.button('前移')).toBeUndefined()
  expect(form.button('移除')).toBeUndefined()
  expect(text(form.view.root)).not.toContain('本次已上传')
  const remove = findAll(form.view.root, item => item.props['aria-label'] === '移除图片 1')[0]
  tap(remove); await settle()
  expect(form.view.props.modelValue).toEqual([])
})

it('keeps failed slots in the limit and preserves selected order when a failed upload is retried', async () => {
  const form = setup('post_image', true)
  form.chooseImage.mockResolvedValueOnce({ tempFilePaths: ['/first', '/second'] })
  form.uploadImage.mockRejectedValueOnce(new Error('连接失败')).mockResolvedValueOnce({ id: 'second', url: '/media/second' }).mockResolvedValueOnce({ id: 'first', url: '/media/first' })
  form.view.exposed.value.choose(); await settle()
  expect(form.view.exposed.value.count).toBe(2)
  expect(form.onPending).toHaveBeenLastCalledWith(1)
  tap(findAll(form.view.root, item => item.props['aria-label'] === '处理上传失败的图片')[0]); await settle()
  expect(form.showActionSheet).toHaveBeenCalledWith({ itemList: ['重试图片', '移除图片'] })
  expect(form.uploadImage.mock.calls.map(call => call[3])).toEqual(['key-1', 'key-2', 'key-1'])
  expect(form.view.props.modelValue).toEqual(['/media/first', '/media/second'])
  expect(form.onPending).toHaveBeenLastCalledWith(0)
})

it('permits failed-slot removal and ignores stale action-sheet selections', async () => {
  const form = setup('post_image', true)
  form.uploadImage.mockRejectedValueOnce(new Error('上传失败'))
  form.view.exposed.value.choose(); await settle()
  form.showActionSheet.mockResolvedValueOnce({ tapIndex: 1 })
  tap(findAll(form.view.root, item => item.props['aria-label'] === '处理上传失败的图片')[0]); await settle()
  expect(form.view.exposed.value.count).toBe(0)
  expect(form.onPending).toHaveBeenLastCalledWith(0)
  form.uploadImage.mockRejectedValueOnce(new Error('上传失败'))
  form.view.exposed.value.choose(); await settle()
  let choose!: (value: { tapIndex: number }) => void
  form.showActionSheet.mockImplementationOnce(() => new Promise(resolve => { choose = resolve }))
  tap(findAll(form.view.root, item => item.props['aria-label'] === '处理上传失败的图片')[0]); await settle()
  form.changeScope(); choose({ tapIndex: 0 }); await settle()
  expect(form.uploadImage).toHaveBeenCalledTimes(2)
})

it('blocks a full nine-image composer and shows a pending tile during upload', async () => {
  const form = setup('post_image', true)
  let complete!: (value: { id: string; url: string }) => void
  form.uploadImage.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  form.view.exposed.value.choose(); await settle()
  expect(text(form.view.root)).toContain('处理中')
  expect(form.view.exposed.value.count).toBe(1)
  expect(form.view.exposed.value.canChoose).toBe(false)
  complete({ id: 'asset', url: '/media/asset' }); await settle()
  form.view.props.modelValue = Array.from({ length: 9 }, (_, index) => `/media/${index}`); await settle()
  expect(form.view.exposed.value.canChoose).toBe(false)
  form.view.exposed.value.choose(); await settle()
  expect(form.chooseImage).toHaveBeenCalledOnce()
})
