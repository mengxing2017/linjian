import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import * as page from '../src/shared/use-page'
import * as submission from '../src/features/school-changes/submission'
import * as upload from '../src/features/school-changes/document-upload'
import { component, findAll, mount, tap, text, type TestNode } from './support/vue-component'

const scope = vi.hoisted(() => ({ listeners: new Set<() => void>() }))
vi.mock('../src/features/school-context/context', () => ({
  onScopeChange: (callback: () => void) => { scope.listeners.add(callback); return () => scope.listeners.delete(callback) },
  clearScope: vi.fn(), invalidateSchool: vi.fn(),
}))
vi.mock('../src/app/navigation', () => ({ openPage: vi.fn() }))

const blank = defineComponent({ setup: () => () => h('view') })
const status = component(new URL('../src/shared/PageStatus.vue', import.meta.url))
const mounted: Array<ReturnType<typeof mount>> = []
beforeEach(() => vi.stubGlobal('document', { activeElement: null }))
afterEach(() => { mounted.splice(0).forEach(view => view.unmount()); vi.unstubAllGlobals(); scope.listeners.clear() })

async function settle() {
  for (let index = 0; index < 15; index++) await Promise.resolve()
  await nextTick()
}
function button(root: TestNode, label: string) {
  const target = findAll(root, item => item.type === 'button' && text(item) === label)[0]
  expect(target, label).toBeTruthy()
  return target
}
function write(root: TestNode, placeholder: string, value: string) {
  const target = findAll(root, item => item.props.placeholder === placeholder)[0]
  ;(target.props['onUpdate:modelValue'] as (value: string) => void)(value)
}
const pending = {
  id: 'request', status: 'pending', from_school_name: '原学校', to_school_name: '目标学校',
  submitted_at: '2026-12-01T00:00:00Z', review_due_at: '2026-12-08T00:00:00Z',
  student_relationship: 'enrolled', documents: [],
}
async function schoolForm() {
  const api = {
    policy: vi.fn().mockResolvedValue({ version: 'v1', max_documents: 3, max_file_bytes: 100, max_total_bytes: 300, review_working_days: 5, notice: '处理告知' }),
    current: vi.fn().mockResolvedValue(null),
    submit: vi.fn().mockResolvedValue(pending),
    cancel: vi.fn().mockResolvedValue({ ...pending, status: 'cancelled' }),
    upload: vi.fn().mockResolvedValue({ id: 'document', mime: 'image/png', available: true, size_bytes: 2 }),
  }
  const notify = vi.fn(), confirm = vi.fn().mockResolvedValue(true)
  const unlink = vi.fn()
  vi.stubGlobal('uni', {
    showToast: notify, chooseImage: vi.fn().mockResolvedValue({ tempFilePaths: ['/tmp/document'] }),
    getFileSystemManager: () => ({ unlink, readFile: ({ success }: { success: (value: unknown) => void }) => success({ data: new ArrayBuffer(2) }) }),
  })
  const screen = component(new URL('../src/features/school-changes/SchoolChange.vue', import.meta.url), {
    './api': { schoolChangesApi: api }, './submission': submission, './document-upload': upload,
    '../identity/session': { session: { user: { id: 'account', bound_school_id: 'from' } }, restoreSession: vi.fn().mockResolvedValue(true), login: vi.fn() },
    '../school-context/api': { schoolsApi: { directory: vi.fn().mockResolvedValue({ items: [{ id: 'to', name: '目标学校' }] }) } },
    '../miniapp-users/api': { miniappUserApi: { profile: vi.fn().mockResolvedValue({ school_name: '原学校' }) } },
    '../../app/credentials': { credentials: { revision: 1 } },
    '../../shared/use-page': { ...page, confirm }, '../../shared/PageStatus.vue': { default: status },
  })
  const view = mount(screen)
  mounted.push(view)
  await view.exposed.value.show()
  tap(button(view.root, '查询正常学校目录')); await settle()
  tap(button(view.root, '目标学校'))
  tap(button(view.root, '在读'))
  write(view.root, '证明材料中的姓名', '测试姓名')
  write(view.root, '选错学校、转学、升学等原因；勿填写无关个人信息', '升学')
  tap(button(view.root, '上传证明')); await settle()
  tap(button(view.root, '阅读后点击确认处理告知')); await settle()
  return { view, api, notify, confirm, unlink }
}

it('confirms one school submission and retains the receipt after hiding the form', async () => {
  const { view, api, notify, unlink } = await schoolForm()
  const submit = button(view.root, '提交换校申请')
  tap(submit); tap(submit); await settle()
  expect(api.submit).toHaveBeenCalledTimes(1)
  expect(notify).toHaveBeenCalledExactlyOnceWith({ title: '申请已提交，等待审核', icon: 'none' })
  expect(text(view.root)).toContain('申请已提交，等待审核')
  expect(text(view.root)).toContain('2026-12-08T00:00:00Z')
  expect(text(view.root)).not.toContain('提交换校申请')
  expect(unlink).toHaveBeenCalled()
})

it('retains the school draft on a rejected submission and never announces success', async () => {
  const { view, api, notify, unlink } = await schoolForm()
  api.submit.mockRejectedValue(Object.assign(new Error('申请材料无效'), { status: 422 }))
  tap(button(view.root, '提交换校申请')); await settle()
  expect(text(view.root)).toContain('申请材料无效')
  expect(text(view.root)).toContain('移除此材料')
  expect(unlink).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
  api.submit.mockResolvedValue(pending)
  tap(button(view.root, '提交换校申请')); await settle()
  expect(api.submit.mock.calls[0]).toEqual(api.submit.mock.calls[1])
})

it('requires a status read after an uncertain school submission instead of blindly writing again', async () => {
  const { view, api, notify } = await schoolForm()
  api.submit.mockRejectedValue(new Error('网络中断'))
  tap(button(view.root, '提交换校申请')); await settle()
  expect(text(view.root)).toContain('提交结果待确认')
  tap(button(view.root, '提交换校申请')); await settle()
  expect(api.submit).toHaveBeenCalledTimes(1)
  api.current.mockResolvedValue(pending)
  tap(button(view.root, '刷新申请状态')); await settle()
  expect(text(view.root)).toContain('审核中')
  expect(notify).not.toHaveBeenCalled()
})

it('confirms withdrawal only after acceptance and respects cancelled confirmation', async () => {
  const { view, api, notify, confirm } = await schoolForm()
  api.current.mockResolvedValue(pending)
  await view.exposed.value.show(); await settle()
  confirm.mockResolvedValueOnce(false)
  tap(button(view.root, '撤回申请')); await settle()
  expect(api.cancel).not.toHaveBeenCalled()
  tap(button(view.root, '撤回申请')); await settle()
  expect(notify).toHaveBeenCalledExactlyOnceWith({ title: '申请已撤回', icon: 'none' })
})

it.each(['hide', 'scope', 'unmount'])('suppresses a late school submission after %s', async action => {
  const { view, api, notify } = await schoolForm()
  let complete!: (value: typeof pending) => void
  api.submit.mockImplementation(() => new Promise(resolve => { complete = resolve }))
  tap(button(view.root, '提交换校申请')); await settle()
  if (action === 'hide') view.exposed.value.hide()
  else if (action === 'scope') scope.listeners.forEach(callback => callback())
  else view.unmount()
  complete(pending); await settle()
  expect(notify).not.toHaveBeenCalled()
  expect(text(view.root)).not.toContain('申请已提交，等待审核')
})

function feedbackForm() {
  let key = 0
  const api = { submit: vi.fn().mockResolvedValue(undefined) }
  const screen = component(new URL('../src/features/feedback/Feedback.vue', import.meta.url), {
    './api': { feedbackApi: api }, '../operations/policy': { uuid: () => `submission-${++key}` },
    '../school-context/context': { requireSchool: vi.fn().mockResolvedValue(true), schoolContext: { id: 'school' }, scopeKey: () => 'scope' },
    '../media/ImageUploads.vue': { default: blank }, '../../shared/PageStatus.vue': { default: status }, '../../shared/use-page': page,
  })
  const view = mount(screen)
  mounted.push(view)
  function fill(value: string) {
    const picker = findAll(view.root, item => typeof item.props.onChange === 'function')[0]
    ;(picker.props.onChange as (event: unknown) => void)({ detail: { value: 0 } })
    write(view.root, '请描述你的意见或遇到的问题', value)
    write(view.root, '联系方式（必填）', '联系信息')
  }
  return { view, api, fill }
}

it('keeps the feedback success through reset watchers but clears it when the next draft starts', async () => {
  const { view, api, fill } = feedbackForm()
  fill('反馈 A'); await settle()
  tap(button(view.root, '提交反馈')); await settle()
  expect(text(view.root)).toContain('已提交，感谢你的反馈。')
  fill('反馈 B'); await settle()
  expect(text(view.root)).not.toContain('已提交，感谢你的反馈。')
  api.submit.mockRejectedValue(new Error('提交失败'))
  tap(button(view.root, '提交反馈')); await settle()
  expect(text(view.root)).toContain('提交失败')
  expect(text(view.root)).not.toContain('已提交，感谢你的反馈。')
  expect(api.submit).toHaveBeenCalledTimes(2)
})

it('does not leave a feedback receipt after the page has been hidden', async () => {
  const { view, api, fill } = feedbackForm()
  let complete!: () => void
  api.submit.mockImplementation(() => new Promise<void>(resolve => { complete = resolve }))
  fill('反馈 A')
  tap(button(view.root, '提交反馈')); await settle()
  view.exposed.value.hide()
  complete(); await settle()
  expect(text(view.root)).not.toContain('已提交，感谢你的反馈。')
})
