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
function setup(purpose = 'feedback_evidence') {
  let scope = 'first', sequence = 0
  const hidden: Array<() => void> = [], listeners = new Set<() => void>()
  const uploadImage = vi.fn().mockResolvedValue({ id: 'asset', url: '/media/asset' })
  const chooseImage = vi.fn().mockResolvedValue({ tempFilePaths: ['/source'] })
  const preparation = { prepare: vi.fn(async (item: { path: string }) => item.path), release: vi.fn(), clear: vi.fn() }
  const onBusy = vi.fn(), onPending = vi.fn()
  vi.stubGlobal('uni', { chooseImage })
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
    modelValue: [], purpose, onBusy, onPending,
    'onUpdate:modelValue': (value: string[]) => { view.props.modelValue = value },
  })
  mounted.push(view)
  const button = (label: string) => findAll(view.root, item => item.type === 'button' && text(item).includes(label))[0]
  return {
    view, uploadImage, chooseImage, preparation, onBusy, onPending, button,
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
