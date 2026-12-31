import * as localFiles from '../src/shared/local-files'
import { discardMaterials } from '../src/shared/material-cache'
import * as form from '../src/pages/user/features/school-changes/form'
import { createSubmissionKeys } from '../src/pages/user/features/school-changes/submission'
import { acceptDocumentUpload } from '../src/pages/user/features/school-changes/document-upload'
import { formatBusinessDateTime } from '../src/pages/user/features/shared/business-date'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { component, findAll, mount, tap, text, type TestNode } from './support/vue-component'

const selection = { tempFilePaths: ['/temporary/evidence.png'] }
const pending = { id: 'request', status: 'pending', from_school_name: '原学校', to_school_name: '目标学校', documents: [{ id: 'document', available: true, mime: 'image/png' }] }
const teardown: (() => void)[] = []
afterEach(() => { teardown.splice(0).forEach(dispose => dispose()); discardMaterials(); vi.unstubAllGlobals() })

function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>(done => { resolve = done })
  return { promise, resolve }
}

async function flush() {
  for (let turn = 0; turn < 20; turn++) await nextTick()
}

function screen() {
  const unlink = vi.fn(), previewImage = vi.fn(), pageScrollTo = vi.fn()
  const chooseImage = vi.fn().mockResolvedValue(selection)
  const settings = { version: 'notice-a', student_number_required: true, max_documents: 3, max_file_bytes: 1024, max_total_bytes: 3072, review_working_days: 3, notice: '告知全文' }
  const credentials = { revision: 1 }
  const api = {
    policy: vi.fn(async () => ({ ...settings })),
    current: vi.fn(async (): Promise<typeof pending | null> => null),
    upload: vi.fn(async () => ({ id: 'document', mime: 'image/png', available: true, size_bytes: 1 })),
    submit: vi.fn(async (_payload: object) => pending),
    document: vi.fn<(id: string, request?: string, signal?: { aborted: boolean }) => Promise<ArrayBuffer>>(async () => new ArrayBuffer(1)),
    cancel: vi.fn(async () => ({ ...pending, status: 'cancelled' })),
  }
  const rect = { top: 400, bottom: 475 }, viewport = { scrollTop: 100 }, window = { windowHeight: 650 }
  const query = { in: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), selectViewport: vi.fn().mockReturnThis(), boundingClientRect: vi.fn().mockReturnThis(), scrollOffset: vi.fn().mockReturnThis(),
    exec: (callback: (rects: object[]) => void) => callback([rect, viewport]) }
  vi.stubGlobal('uni', {
    chooseImage, previewImage, pageScrollTo, getWindowInfo: () => window, createSelectorQuery: () => query, env: { USER_DATA_PATH: '/private' },
    getFileSystemManager: () => ({ unlink, readFile: ({ success }: { success: (value: { data: ArrayBuffer }) => void }) => success({ data: new ArrayBuffer(1) }),
      writeFile: ({ success }: { success: () => void }) => success() }),
  })
  const blank = defineComponent({ setup: () => () => h('view') })
  const view = mount(component(new URL('../src/pages/user/features/school-changes/SchoolChange.vue', import.meta.url), {
    './form': form,
    '../shared/business-date': { formatBusinessDateTime },
    '../../shared/local-files': localFiles,
    './api': { schoolChangesApi: api },
    './submission': { createSubmissionKeys },
    './document-upload': { acceptDocumentUpload },
    '../identity/session': { session: { user: { id: 'me', bound_school_id: 'old' } }, restoreSession: async () => {}, login: vi.fn() },
    '../school-context/api': { schoolsApi: { directory: async () => ({ items: [{ id: 'old', name: '原学校' }, { id: 'target', name: '目标学校' }] }) } },
    '../school-context/school-directory-display': { schoolDirectoryDisplay: () => ({ read: () => undefined, write() {}, clear() {} }) },
    '../miniapp-users/api': { miniappUserApi: { profile: async () => ({ school_name: '原学校' }) } },
    '../../app/credentials': { credentials },
    '../../shared/use-page': { confirm: async () => true, handlePageError: (error: Error) => error.message, usePage: () => ({ busy: ref(false), error: ref(''), run: async (action: (current: () => boolean) => Promise<void>) => action(() => true) }) },
    '../../shared/PageStatus.vue': { default: blank },
  }))
  teardown.push(view.unmount)
  function button(label: string) {
    const item = findAll(view.root, target => target.type === 'button' && text(target).trim() === label)[0]
    expect(item, label).toBeDefined()
    return item
  }
  function field(id: string) { return findAll(view.root, item => item.props.id === `school-change-${id}-input`)[0] }
  function fire(node: TestNode, name: string, value?: object) { (node.props[name] as (event?: object) => void)(value) }
  function input(id: string, value: string) { fire(field(id), 'onInput', { detail: { value } }) }
  async function draft() {
    tap(button('请选择目标学校›')); await flush()
    tap(button('搜索')); await flush()
    tap(button('目标学校')); await flush()
    tap(button('在读'))
    input('name', '  小林 '); input('reason', ' 转学 ')
    tap(button('上传证明')); await flush()
  }
  async function consent() {
    tap(button('处理告知 ›')); await flush()
    expect(text(view.root)).toContain('告知全文')
    tap(button('关闭')); await flush()
    const checkbox = button('☐我已阅读并确认处理告知')
    expect(checkbox.props['aria-checked']).toBe(false)
    tap(checkbox); await flush()
  }
  async function complete() { await draft(); input('number', ' 001A '); await consent() }
  return { ...view, button, field, fire, input, draft, consent, complete, api, credentials, settings, chooseImage, unlink, previewImage, rect, window, pageScrollTo, query }
}

it.each([true, false])('retains selected evidence across native picker transitions (show first: %s) and opens full preview', async showFirst => {
  const view = screen(), choice = deferred<typeof selection>()
  view.chooseImage.mockReturnValueOnce(choice.promise)
  await view.exposed.value.show()
  tap(view.button('上传证明'))
  view.exposed.value.hide()
  if (showFirst) await view.exposed.value.show()
  choice.resolve(selection); await flush()
  if (!showFirst) {
    expect(view.api.upload).not.toHaveBeenCalled()
    await view.exposed.value.show(); await flush()
  }
  expect(view.api.upload).toHaveBeenCalledTimes(1)
  const image = findAll(view.root, item => item.type === 'image')[0]
  expect(image.props.mode).toBe('aspectFit')
  view.previewImage.mockImplementation(async () => view.exposed.value.hide())
  tap(image); await flush()
  expect(view.previewImage).toHaveBeenCalledWith({ urls: ['/temporary/evidence.png'], current: '/temporary/evidence.png' })
  expect(view.unlink).not.toHaveBeenCalled()
  await view.exposed.value.show()
  tap(view.button('移除')); await flush()
  expect(view.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/temporary/evidence.png' }))
})

it('does not upload a picker callback from another account scope', async () => {
  const view = screen(), choice = deferred<typeof selection>()
  view.chooseImage.mockReturnValueOnce(choice.promise)
  await view.exposed.value.show()
  tap(view.button('上传证明')); view.exposed.value.hide()
  view.credentials.revision++
  choice.resolve(selection); await flush()
  expect(view.api.upload).not.toHaveBeenCalled()
  expect(view.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/temporary/evidence.png' }))
})

it('locates missing fields, requires a conditional number and a fresh confirmation, then sends a normalized draft only once', async () => {
  const view = screen()
  await view.exposed.value.show()
  expect(text(view.root)).not.toContain('告知全文')
  tap(view.button('提交换校申请')); await flush()
  expect(text(view.root)).toContain('请选择学生关系')
  expect(view.query.select).toHaveBeenCalledWith('#school-change-target')
  expect(view.api.submit).not.toHaveBeenCalled()
  await view.draft(); await view.consent()
  tap(view.button('提交换校申请')); await flush()
  expect(text(view.root)).toContain('请填写学生编号')
  expect(view.api.submit).not.toHaveBeenCalled()
  view.input('number', ' 001A ')
  view.settings.version = 'notice-b'
  await view.exposed.value.refresh()
  expect(text(view.root)).toContain('请重新阅读并确认')
  await view.consent()
  const submit = view.button('提交换校申请')
  tap(submit); tap(submit); await flush()
  expect(view.api.submit).toHaveBeenCalledTimes(1)
  expect(view.api.submit).toHaveBeenCalledWith({ to_school_id: 'target', student_relationship: 'enrolled', declared_student_name: '小林', declared_student_number: '001A', reason: '转学', document_ids: ['document'], consent_version: 'notice-b', submission_key: expect.any(String) })
  expect(text(view.root)).toContain('审核中')
  tap(view.button('预览证明材料 1')); await flush()
  expect(view.api.document).toHaveBeenCalledWith('document', undefined, expect.objectContaining({ aborted: false }))
  expect(findAll(view.root, item => item.type === 'button' && text(item) === '移除')).toHaveLength(0)
})

it('reuses a finished download after closing and removes it when the request is processed', async () => {
  const view = screen(), download = deferred<ArrayBuffer>()
  view.api.current.mockResolvedValue(pending)
  view.api.document.mockReturnValueOnce(download.promise)
  await view.exposed.value.show()
  const trigger = view.button('预览证明材料 1')
  tap(trigger); tap(trigger); await flush()
  expect(text(view.root)).toContain('正在加载证明材料')
  expect(view.api.document).toHaveBeenCalledTimes(1)
  const signal = view.api.document.mock.calls[0][2]
  tap(view.button('关闭')); await flush()
  expect(signal?.aborted).toBe(false)
  download.resolve(new ArrayBuffer(1)); await flush()
  expect(findAll(view.root, item => item.type === 'image')).toHaveLength(0)
  tap(trigger); await flush()
  const image = findAll(view.root, item => item.type === 'image')[0]
  expect(image.props.src).toMatch(/^\/private\/linjian-own-material-/)
  expect(view.api.document).toHaveBeenCalledTimes(1)
  view.exposed.value.hide(); await flush()
  expect(view.unlink).not.toHaveBeenCalled()
  view.api.current.mockResolvedValue({ ...pending, status: 'approved' })
  await view.exposed.value.show()
  expect(view.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: image.props.src }))
})

it('checks uncertain results and retries only the original payload and key on an explicit tap', async () => {
  const view = screen()
  await view.exposed.value.show(); await view.complete()
  view.api.submit.mockRejectedValueOnce({ status: 200, code: 'invalid_document' })
  view.api.current.mockRejectedValueOnce(new Error('核对失败'))
  tap(view.button('提交换校申请')); await flush()
  expect(text(view.root)).toContain('核对失败')
  expect(text(view.root)).not.toContain('重试原申请')
  expect(view.api.submit).toHaveBeenCalledTimes(1)
  tap(view.button('核对申请状态')); await flush()
  tap(view.button('重试原申请')); await flush()
  expect(view.api.submit).toHaveBeenCalledTimes(2)
  expect(view.api.submit.mock.calls[1]).toEqual(view.api.submit.mock.calls[0])
})

it('keeps an earlier uncertain write locked if its replay is rate limited or consent changes', async () => {
  const view = screen()
  await view.exposed.value.show(); await view.complete()
  view.api.submit.mockRejectedValueOnce({ status: 503 })
  tap(view.button('提交换校申请')); await flush()
  view.api.submit.mockRejectedValueOnce({ status: 429 })
  tap(view.button('重试原申请')); await flush()
  expect(text(view.root)).toContain('操作过于频繁')
  expect(text(view.root)).not.toContain('提交换校申请')
  view.settings.version = 'notice-b'
  tap(view.button('核对申请状态')); await flush()
  expect(text(view.root)).toContain('原申请仍待核对')
  expect(text(view.root)).not.toContain('重试原申请')
  expect(view.api.submit).toHaveBeenCalledTimes(2)
})

it('uses a matching terminal record but does not treat an unrelated old record as confirmation', async () => {
  const view = screen()
  const result = { ...pending, status: 'rejected', to_school_id: 'target', consent_version: 'notice-a' }
  view.api.current.mockResolvedValueOnce({ ...result, id: 'old-request' })
  await view.exposed.value.show(); await view.complete()
  view.api.submit.mockRejectedValueOnce({ status: 0 })
  view.api.current.mockResolvedValueOnce({ ...result, id: 'old-request' })
  tap(view.button('提交换校申请')); await flush()
  expect(text(view.root)).toContain('重试原申请')
  view.api.current.mockResolvedValueOnce(result)
  tap(view.button('核对申请状态')); await flush()
  expect(text(view.root)).toContain('未通过')
  expect(text(view.root)).not.toContain('重试原申请')
  expect(view.api.submit).toHaveBeenCalledTimes(1)
})

it('reconciles a write that completes after hide and resolves a pending conflict without posting again', async () => {
  const view = screen(), operation = deferred<typeof pending>()
  await view.exposed.value.show(); await view.complete()
  view.api.submit.mockReturnValueOnce(operation.promise)
  tap(view.button('提交换校申请')); view.exposed.value.hide()
  await view.exposed.value.show()
  view.api.current.mockResolvedValueOnce(pending)
  operation.resolve(pending); await flush()
  expect(text(view.root)).toContain('审核中')
  expect(view.api.submit).toHaveBeenCalledTimes(1)
  tap(view.button('撤回申请')); await flush()
  expect(text(view.root)).toContain('申请已撤回')
  await view.complete()
  view.api.submit.mockRejectedValueOnce({ status: 409, code: 'school_change_pending' })
  view.api.current.mockResolvedValueOnce(pending)
  tap(view.button('提交换校申请')); await flush()
  expect(text(view.root)).toContain('审核中')
  expect(view.api.submit).toHaveBeenCalledTimes(2)
})

it('rejects excess upload size and guides replacement after a document becomes unavailable', async () => {
  const view = screen()
  await view.exposed.value.show()
  view.settings.max_file_bytes = 0
  await view.exposed.value.refresh()
  tap(view.button('上传证明')); await flush()
  expect(view.api.upload).not.toHaveBeenCalled()
  expect(text(view.root)).toContain('单张大小限制')
  view.settings.max_file_bytes = 1024
  await view.exposed.value.refresh(); await view.complete()
  view.api.submit.mockRejectedValueOnce({ status: 409, code: 'school_change_document_unavailable' })
  tap(view.button('提交换校申请')); await flush()
  expect(text(view.root)).toContain('请移除原材料后重新上传')
  tap(view.button('提交换校申请')); await flush()
  expect(view.api.submit).toHaveBeenCalledTimes(1)
})

it('moves only obscured inputs, avoids double compensation and clears the keyboard inset', async () => {
  const view = screen()
  await view.exposed.value.show()
  const reason = view.field('reason')
  view.fire(reason, 'onFocus')
  view.fire(reason, 'onKeyboardheightchange', { detail: { height: 300 } }); await flush()
  expect(view.query.select).toHaveBeenCalledWith('#school-change-reason-input')
  expect(view.pageScrollTo).toHaveBeenCalledWith({ scrollTop: 237, duration: 120 })
  view.pageScrollTo.mockClear()
  view.window.windowHeight = 350; view.rect.top = 220; view.rect.bottom = 300
  view.fire(reason, 'onKeyboardheightchange', { detail: { height: 300 } }); await flush()
  expect(view.pageScrollTo).not.toHaveBeenCalled()
  expect(view.root.children[0].props.style).toBeUndefined()
  view.input('reason', '保留原输入')
  view.fire(reason, 'onKeyboardheightchange', { detail: { height: 0 } }); await flush()
  expect(view.field('reason').props.value).toBe('保留原输入')
})
