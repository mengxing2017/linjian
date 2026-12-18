import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import type { HomeMenuTag } from '../src/features/community/api'
import * as tagState from '../src/features/community/publish-tags'
import * as draftState from '../src/features/community/post-draft'
import * as exitState from '../src/features/community/publish-exit'
import * as draftLimits from '../src/features/community/draft-limits'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
const blank = defineComponent({ setup: () => () => h('view') })
const picker = component(new URL('../src/features/community/PublishTagPicker.vue', import.meta.url), { './publish-tags': tagState })
const candidates: HomeMenuTag[] = [{ id: 'campus', name: '校园', menu_status: 'hot', source_type: 'admin', enable_status: 'enabled', sort_order: 0, revision: 1, created_at: '' }]
async function settle() {
  for (let index = 0; index < 12; index++) await Promise.resolve()
  await nextTick()
}
function setup(options: { draft?: Record<string, unknown>; edit?: boolean; ensure?: () => Promise<boolean> } = {}) {
  let scope = 'scope'
  const listeners: (() => void)[] = []
  const communityApi = {
    post: vi.fn().mockResolvedValue({ author_id: 'account', title: '', content: '原帖', tags: ['校园', '旧标签'], images: [], image_asset_ids: [], revision: 3 }),
    create: vi.fn().mockResolvedValue({ id: 'post', revision: 1, audit_status: 'pending' }),
    update: vi.fn().mockResolvedValue({ id: 'post', revision: 4, audit_status: 'pending' }),
  }
  const menu = { public: vi.fn().mockResolvedValue({ tags: candidates }) }
  const storage = new Map<string, unknown>()
  if (options.draft) storage.set(draftState.postDraftKey('account', 'school', options.edit ? 'post' : undefined), options.draft)
  const keepDraftImages = vi.fn().mockResolvedValue({ lease_days: 7 })
  const leave = vi.fn().mockResolvedValue(undefined)
  const redirect = vi.fn().mockResolvedValue(undefined)
  const ensure = vi.fn(options.ensure ?? (() => Promise.resolve(true)))
  const phone = defineComponent({ setup: (_, { expose }) => { expose({ ensure, close: vi.fn() }); return () => h('view') } })
  let imageEvents!: (event: 'busy' | 'pending', value: boolean | number) => void
  const chooseImages = vi.fn()
  const imageUploads = defineComponent({ emits: ['busy', 'pending'], setup: (_, { emit, expose }) => { imageEvents = emit; expose({ choose: chooseImages, count: ref(0), canChoose: ref(true) }); return () => h('view') } })
  const onScopeChange = (callback: () => void) => { listeners.push(callback); return vi.fn() }
  vi.stubGlobal('uni', {
    getStorageSync: (key: string) => storage.get(key),
    setStorageSync: (key: string, value: unknown) => storage.set(key, JSON.parse(JSON.stringify(value))),
    removeStorageSync: (key: string) => storage.delete(key),
    hideKeyboard: vi.fn(), showToast: vi.fn(), showModal: vi.fn(), navigateBack: leave, redirectTo: redirect,
  })
  const screen = component(new URL('../src/features/community/Publish.vue', import.meta.url), {
    '../../shared/AppIcon.vue': { default: blank },
    './post-invalidations': { invalidatePost: vi.fn() },
    './post-draft': draftState,
    './draft-limits': draftLimits,
    './api': { communityApi, homeMenuApi: menu, normalizePostContent: (value: unknown) => value },
    '../school-context/context': { schoolContext: { id: 'school', school: { id: 'school', name: '学校' } }, requireSchool: vi.fn().mockResolvedValue(true), scopeKey: () => scope, onScopeChange },
    '../identity/session': { session: { user: { id: 'account' } } },
    '../media/files': { keepDraftImages },
    '../operations/policy': { uuid: () => 'draft-id' },
    '../media/ImageUploads.vue': { default: imageUploads },
    '../../shared/use-page': {
      usePage: (clear: () => void) => {
        onScopeChange(clear)
        return { busy: ref(false), error: ref(''), run: async (action: (current: () => boolean) => Promise<void>) => action(() => true) }
      },
      confirm: vi.fn().mockResolvedValue(true), handlePageError: (error: Error) => error.message,
    },
    '../../shared/PageStatus.vue': { default: blank },
    '../miniapp-users/PhoneBindingPanel.vue': { default: phone },
    './publish-exit': exitState,
    '../../app/navigation': { leavePublish: leave, finishPublish: leave },
    '../identity/return-target': { clearReturnTarget: vi.fn() },
    './PublishTagPicker.vue': { default: picker },
    './publish-tags': tagState,
  })
  const mounted = mount(screen, options.edit ? { id: 'post' } : {})
  const button = (label: string) => findAll(mounted.root, target => target.type === 'button' && text(target) === label)[0]
  const openTags = () => tap(findAll(mounted.root, target => target.props['aria-label'] === '选择标签')[0])
  const write = (value: string) => (findAll(mounted.root, target => target.type === 'textarea')[0].props.onInput as (event: unknown) => void)({ detail: { value } })
  return { mounted, button, openTags, write, communityApi, menu, storage, leave, redirect, ensure, imageEvents, chooseImages, changeScope: () => { scope = 'next'; listeners.forEach(callback => callback()) } }
}

it.each([false, true])('shows only lightweight tools and a single native submit with edit=%s', async edit => {
  const { mounted, button } = setup({ edit })
  await mounted.exposed.value.show(); await settle()
  const headings = findAll(mounted.root, target => target.props.class === 'heading')
  expect(headings).toHaveLength(0)
  for (const label of ['取消', '保存本地草稿', '丢弃草稿', '公开', '仅自己可见', '图片 / 设置', '更多']) expect(button(label)).toBeUndefined()
  expect(button(edit ? '保存' : '发布')).toBeTruthy()
  expect(findAll(mounted.root, target => target.props['form-type'] === 'submit')).toHaveLength(1)
  const toolbar = findAll(mounted.root, target => target.props.class === 'emoji-toolbar')[0]
  expect(findAll(toolbar, target => target.type === 'button').map(tool => tool.props['aria-label'] ?? text(tool)))
    .toEqual(['添加图片', '选择标签', '添加标题', '选择表情', edit ? '保存' : '发布'])
  expect(findAll(mounted.root, target => target.type === 'navigator')).toHaveLength(0)
  expect(text(mounted.root)).not.toContain('网络中断')
  expect(text(mounted.root)).not.toContain('首次发布需')
  mounted.unmount()
})

it.each([false, true])('restores and submits an emoji from the post canvas with edit=%s', async edit => {
  const first = setup({ edit })
  await first.mounted.exposed.value.show(); await settle()
  first.write('前后'); await settle()
  const input = findAll(first.mounted.root, target => target.type === 'textarea')[0]
  ;(input.props.onBlur as (event: unknown) => void)({ detail: { cursor: 1 } })
  tap(findAll(first.mounted.root, target => target.props['aria-label'] === '选择表情')[0]); await settle()
  tap(findAll(first.mounted.root, target => target.props['aria-label'] === '露齿笑')[0]); await settle()
  first.mounted.exposed.value.hide(); await settle()
  const draft = first.storage.get(draftState.postDraftKey('account', 'school', edit ? 'post' : undefined)) as Record<string, unknown>
  expect(draft).toMatchObject({ content: '前😀后' })
  first.mounted.unmount()

  const restored = setup({ edit, draft })
  await restored.mounted.exposed.value.show(); await settle()
  expect(findAll(restored.mounted.root, target => target.type === 'textarea')[0].props.value).toBe('前😀后')
  tap(findAll(restored.mounted.root, target => target.props['aria-label'] === '选择表情')[0]); await settle()
  tap(findAll(restored.mounted.root, target => target.props['aria-label'] === '露齿笑')[0]); await settle()
  const form = findAll(restored.mounted.root, target => target.type === 'form')[0]
  ;(form.props.onSubmit as (event: unknown) => void)({ detail: { value: { content: '前😀后' } } })
  await settle()
  const writeApi = edit ? restored.communityApi.update : restored.communityApi.create
  expect(writeApi).toHaveBeenCalledOnce()
  expect(writeApi.mock.calls[0][edit ? 2 : 1]).toMatchObject({ content: '前😀后😀' })
  restored.mounted.unmount()
})

it('keeps candidates off the form and submits only confirmed names with IDs', async () => {
  const { mounted, openTags, button, write, communityApi } = setup()
  await mounted.exposed.value.show(); await settle()
  expect(findAll(mounted.root, target => target.type === 'button' && text(target).includes('校园'))).toHaveLength(0)
  expect(findAll(mounted.root, target => target.type === 'input')).toHaveLength(0)
  write('正文'); openTags(); await settle()
  tap(findAll(mounted.root, target => target.props['aria-label'] === '校园，未选中')[0]); await settle()
  tap(button('确定')); await settle()
  tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledWith('school', { audience: 'public', title: '', content: '正文', image_asset_ids: [], tags: ['校园'], candidate_tag_ids: ['campus'] })
  mounted.unmount()
})

it('preserves oversized pasted input and only saves after it is shortened', async () => {
  const { mounted, write, storage } = setup()
  await mounted.exposed.value.show(); await settle()
  const save = vi.spyOn(uni, 'setStorageSync')
  write('😀'.repeat(20001))
  await settle()
  mounted.exposed.value.hide()
  expect(storage.has(draftState.postDraftKey('account', 'school'))).toBe(false)
  expect(findAll(mounted.root, target => target.type === 'textarea')[0].props.value).toBe('😀'.repeat(20001))
  write('😀'.repeat(20000)); await settle()
  mounted.exposed.value.hide()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toMatchObject({ content: '😀'.repeat(20000) })
  mounted.exposed.value.hide()
  expect(save).toHaveBeenCalledOnce()
  await mounted.exposed.value.show()
  write('后续修改')
  mounted.exposed.value.hide()
  expect(save).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('does not overwrite an oversized draft when auto-save is refused', async () => {
  const original = { content: 'x'.repeat(20001), ...tagState.publishTagDraft(tagState.emptyPublishTags()) }
  const { mounted, storage } = setup({ draft: original })
  await mounted.exposed.value.show(); await settle()
  mounted.exposed.value.hide()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toEqual(original)
  expect(uni.showToast).toHaveBeenCalledWith(expect.objectContaining({ icon: 'none' }))
  mounted.unmount()
})

it('preserves pending draft names across hides and blocks submission until confirmed removal', async () => {
  const { mounted, openTags, button, communityApi, storage } = setup({ draft: { content: '草稿正文', ...tagState.publishTagDraft(tagState.matchPublishTags(['校园','自定义'], candidates)) } })
  await mounted.exposed.value.show(); await settle()
  tap(button('发布')); await settle()
  expect(communityApi.create).not.toHaveBeenCalled()
  mounted.exposed.value.hide(); await settle()
  const saved = storage.get(draftState.postDraftKey('account', 'school')) as Record<string, unknown>
  expect(saved.schema_version).toBe(3)
  expect(saved.tag_selection).toMatchObject({ unresolved: ['自定义'] })
  await mounted.exposed.value.show(); openTags(); await settle()
  tap(button('自定义 · 确认移除')); await settle()
  tap(button('确定')); await settle()
  tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledOnce()
  expect(storage.size).toBe(0)
  mounted.unmount()
})

it('restores IDs for editable candidates and retains original historical names', async () => {
  const { mounted, button, communityApi } = setup({ edit: true })
  await mounted.exposed.value.show(); await settle()
  tap(button('保存')); await settle()
  expect(communityApi.update).toHaveBeenCalledWith('school', 'post', { audience: 'public', title: '', content: '原帖', image_asset_ids: [], tags: ['校园', '旧标签'], candidate_tag_ids: ['campus'], revision: 3 })
  mounted.unmount()
})

it('closes a temporary selection on cancel and scope change without leaving or saving it', async () => {
  const { mounted, openTags, leave, changeScope, storage } = setup()
  await mounted.exposed.value.show(); openTags(); await settle()
  tap(findAll(mounted.root, target => target.props['aria-label'] === '校园，未选中')[0]); await settle()
  mounted.exposed.value.cancel(); await settle()
  expect(leave).not.toHaveBeenCalled()
  expect(text(mounted.root)).not.toContain('已选 1')
  openTags(); await settle()
  changeScope(); await settle()
  mounted.exposed.value.hide()
  expect(findAll(mounted.root, target => target.props.role === 'dialog')).toHaveLength(0)
  expect(storage.size).toBe(0)
  mounted.unmount()
})

it('refreshes stale candidates without retrying or discarding the draft', async () => {
  const { mounted, button, menu, communityApi, storage } = setup({ draft: { content: '保留正文', ...tagState.publishTagDraft(tagState.matchPublishTags(['校园'], candidates)) } })
  await mounted.exposed.value.show(); await settle()
  communityApi.create.mockRejectedValueOnce(Object.assign(new Error('候选标签已失效，请重新选择'), { code: 'validation' }))
  menu.public.mockResolvedValueOnce({ tags: [] })
  tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledOnce()
  expect(text(mounted.root)).toContain('请打开标签重新确认')
  expect((findAll(mounted.root, target => target.type === 'textarea')[0].props.value)).toBe('保留正文')
  mounted.exposed.value.hide()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toMatchObject({ tag_selection: { unresolved: ['校园'] } })
  mounted.unmount()
})

it.each([0, 300])('keeps %s candidates out of the main form and permits untagged publication', async count => {
  const { mounted, button, write, menu, communityApi } = setup()
  menu.public.mockResolvedValueOnce({ tags: Array.from({ length: count }, (_, index) => ({ ...candidates[0], id: `tag-${index}`, name: `候选${index}` })) })
  await mounted.exposed.value.show(); await settle()
  expect(findAll(mounted.root, target => target.type === 'button' && text(target).includes('候选'))).toHaveLength(0)
  write('无需标签的正文'); await nextTick(); tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledWith('school', expect.objectContaining({ tags: [], candidate_tag_ids: [] }))
  mounted.unmount()
})

it('requires reconfirming refreshed historical selections before an edit can be retried', async () => {
  const { mounted, button, openTags, menu, communityApi } = setup({ edit: true })
  await mounted.exposed.value.show(); await settle()
  communityApi.update.mockRejectedValueOnce(Object.assign(new Error('候选标签已失效，请重新选择'), { code: 'validation' }))
  menu.public.mockResolvedValueOnce({ tags: [] })
  tap(button('保存')); await settle()
  tap(button('保存')); await settle()
  expect(communityApi.update).toHaveBeenCalledOnce()
  openTags(); await settle(); tap(button('确定')); await settle()
  tap(button('保存')); await settle()
  expect(communityApi.update).toHaveBeenCalledTimes(2)
  expect(communityApi.update).toHaveBeenLastCalledWith('school', 'post', expect.objectContaining({ tags: ['校园', '旧标签'], candidate_tag_ids: [] }))
  mounted.unmount()
})

it('preserves oversized original tag drafts on failed restore and page hide', async () => {
  const draft = { content: '重要正文', ...tagState.publishTagDraft({ selected: [], retained: [], unresolved: Array(101).fill('标签') }) }
  const { mounted, storage } = setup({ draft })
  vi.mocked(uni.showModal).mockImplementation((options: any) => options.success({ confirm: true }))
  await expect(mounted.exposed.value.show()).rejects.toThrow('原草稿已保留')
  mounted.exposed.value.hide()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toEqual(draft)
  mounted.unmount()
})


it('restores author-only drafts and creates privately in the first request', async () => {
  const { mounted, button, communityApi } = setup({ draft: { content: '私密草稿', audience: 'author_only', ...tagState.publishTagDraft(tagState.emptyPublishTags()) } })
  await mounted.exposed.value.show(); await settle()
  expect(button('仅自己可见')).toBeUndefined()
  tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledWith('school', expect.objectContaining({ audience: 'author_only', content: '私密草稿' }))
  mounted.unmount()
})
it('retains restored privacy without exposing an audience control', async () => {
  const { mounted, button, write, storage } = setup({ draft: { content: '私密草稿', audience: 'author_only', ...tagState.publishTagDraft(tagState.emptyPublishTags()) } })
  await mounted.exposed.value.show(); await settle()
  write('仅自己可见的草稿')
  expect(button('公开')).toBeUndefined()
  mounted.exposed.value.hide(); await settle()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toMatchObject({ audience: 'author_only' })
  mounted.unmount()
})

it.each([false, true])('sends the native snapshot once and navigates without a success modal with edit=%s', async edit => {
  const { mounted, communityApi, leave, redirect, storage } = setup({ edit })
  await mounted.exposed.value.show(); await settle()
  const form = findAll(mounted.root, target => target.type === 'form')[0]
  const submit = form.props.onSubmit as (event: unknown) => void
  submit({ detail: { value: { content: '最后输入的\n正文😀' } } })
  submit({ detail: { value: { content: '重复点击' } } })
  await settle()
  const writeApi = edit ? communityApi.update : communityApi.create
  expect(writeApi).toHaveBeenCalledOnce()
  expect(writeApi.mock.calls[0][edit ? 2 : 1]).toMatchObject({ content: '最后输入的\n正文😀' })
  expect(uni.showModal).not.toHaveBeenCalled()
  if (edit) expect(redirect).toHaveBeenCalledExactlyOnceWith({ url: '/pages/index/detail?school=school&id=post' })
  else expect(leave).toHaveBeenCalledExactlyOnceWith('school', 'post')
  expect(storage.has(draftState.postDraftKey('account', 'school', edit ? 'post' : undefined))).toBe(false)
  mounted.unmount()
})

it('does not convert navigation failure into another publishing attempt', async () => {
  const { mounted, button, write, communityApi, leave } = setup()
  await mounted.exposed.value.show(); await settle()
  leave.mockRejectedValueOnce(new Error('导航失败'))
  write('只发一次'); await nextTick(); tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledOnce()
  expect(uni.showToast).toHaveBeenCalledWith({ title: '提交成功，页面暂时无法打开', icon: 'none' })
  expect(button('发布').props.disabled).toBe(true)
  expect(uni.showModal).not.toHaveBeenCalled()
  mounted.unmount()
})

it.each([0, 503])('retains a durable unknown marker and blocks blind retries after status %s', async status => {
  const { mounted, button, write, communityApi, storage } = setup()
  await mounted.exposed.value.show(); await settle()
  communityApi.create.mockRejectedValueOnce(Object.assign(new Error('连接中断'), { status }))
  write('结果需要核对'); await nextTick(); tap(button('发布')); await settle()
  expect(text(mounted.root)).not.toContain('提交结果待核对')
  expect(text(mounted.root)).not.toContain('我的发布')
  expect(uni.showToast).toHaveBeenCalledWith({ title: '网络连接异常，请稍后再试', icon: 'none' })
  expect(button('发布').props.disabled).toBe(true)
  const key = draftState.postDraftKey('account', 'school')
  expect(storage.get(key)).toMatchObject({ content: '结果需要核对', submission_unconfirmed: true })
  const form = findAll(mounted.root, target => target.type === 'form')[0]
  ;(form.props.onSubmit as (event: unknown) => void)({ detail: { value: { content: '结果需要核对' } } })
  expect(communityApi.create).toHaveBeenCalledOnce()
  const draft = storage.get(key) as Record<string, unknown>
  mounted.unmount()
  const restored = setup({ draft })
  await restored.mounted.exposed.value.show(); await settle()
  expect(restored.button('发布').props.disabled).toBe(true)
  expect(text(restored.mounted.root)).not.toContain('暂不能再次发布')
  restored.mounted.unmount()
})

it('allows editing before verification but never automatically sends after verification', async () => {
  const { mounted, button, write, communityApi, ensure, storage } = setup({ ensure: async () => false })
  await mounted.exposed.value.show(); await settle()
  write('先写正文'); await nextTick()
  expect(ensure).not.toHaveBeenCalled()
  tap(button('发布')); await settle()
  expect(communityApi.create).not.toHaveBeenCalled()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toMatchObject({ content: '先写正文' })
  ensure.mockResolvedValue(true); await settle()
  expect(communityApi.create).not.toHaveBeenCalled()
  tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledOnce()
  mounted.unmount()
})

it.each(['hide', 'scope'])('does not send a stale intent if the page changes during verification: %s', async action => {
  let verify!: (value: boolean) => void
  const { mounted, button, write, communityApi, ensure, changeScope } = setup({ ensure: () => new Promise(resolve => { verify = resolve }) })
  await mounted.exposed.value.show(); await settle()
  write('旧页面正文'); await nextTick(); tap(button('发布')); await settle()
  expect(ensure).toHaveBeenCalledOnce()
  if (action === 'hide') mounted.exposed.value.hide()
  else changeScope()
  verify(true); await settle()
  expect(communityApi.create).not.toHaveBeenCalled()
  mounted.unmount()
})

it('keeps publishing disabled until uploads and failed image preparations are resolved', async () => {
  const { mounted, button, write, communityApi, imageEvents } = setup()
  await mounted.exposed.value.show(); await settle()
  write('带图片正文'); imageEvents('busy', true); await nextTick()
  expect(button('发布').props.disabled).toBe(true)
  tap(button('发布')); await settle()
  imageEvents('busy', false); imageEvents('pending', 1); await nextTick()
  expect(button('发布').props.disabled).toBe(true)
  tap(button('发布')); await settle()
  expect(communityApi.create).not.toHaveBeenCalled()
  imageEvents('pending', 0); await nextTick(); tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledOnce()
  mounted.unmount()
})

it.each(['hide', 'unmount', 'scope'])('does not clear another page round or navigate after a late publish success: %s', async action => {
  let complete!: (value: unknown) => void
  const { mounted, button, write, communityApi, leave, storage, changeScope } = setup()
  await mounted.exposed.value.show(); await settle()
  communityApi.create.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  write('发出请求的正文'); await nextTick(); tap(button('发布')); await settle()
  expect(communityApi.create).toHaveBeenCalledOnce()
  if (action === 'hide') mounted.exposed.value.hide()
  else if (action === 'unmount') mounted.unmount()
  else { changeScope(); await nextTick(); write('新上下文的草稿'); await nextTick() }
  complete({ id: 'post', revision: 1, audit_status: 'approved' }); await settle()
  expect(leave).not.toHaveBeenCalled()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toMatchObject({ content: '发出请求的正文', submission_unconfirmed: true })
  if (action === 'scope') expect(findAll(mounted.root, target => target.type === 'textarea')[0].props.value).toBe('新上下文的草稿')
  if (action !== 'unmount') mounted.unmount()
})

it('opens the image picker directly and adds a stable inline title without settings', async () => {
  const { mounted, chooseImages } = setup()
  await mounted.exposed.value.show(); await settle()
  tap(findAll(mounted.root, target => target.props['aria-label'] === '添加图片')[0]); await settle()
  expect(chooseImages).toHaveBeenCalledOnce()
  expect(findAll(mounted.root, target => target.type === 'input')).toHaveLength(0)
  const titleTool = findAll(mounted.root, target => target.props['aria-label'] === '添加标题')[0]
  tap(titleTool); await settle()
  const title = findAll(mounted.root, target => target.type === 'input')[0]
  ;(title.props.onInput as (event: unknown) => void)({ detail: { value: '可选标题' } }); await settle()
  ;(title.props.onInput as (event: unknown) => void)({ detail: { value: '' } }); await settle()
  tap(titleTool); await settle()
  expect(findAll(mounted.root, target => target.type === 'input')[0]).toBe(title)
  expect(findAll(mounted.root, target => target.props.id === 'publish-options')).toHaveLength(0)
  mounted.unmount()
})

it('leaves directly without an exit selection while preserving scoped draft recovery', async () => {
  const { mounted, write, storage, leave } = setup()
  await mounted.exposed.value.show(); await settle()
  write('退出时保留正文'); await settle()
  mounted.exposed.value.cancel(); await settle()
  expect(leave).toHaveBeenCalledOnce()
  expect(uni.showModal).not.toHaveBeenCalled()
  expect(storage.get(draftState.postDraftKey('account', 'school'))).toMatchObject({ content: '退出时保留正文' })
  mounted.unmount()
})

it('preserves author-only visibility and the existing title when editing', async () => {
  const { mounted, button, communityApi } = setup({ edit: true })
  communityApi.post.mockResolvedValueOnce({ author_id: 'account', title: '旧标题', content: '私密正文', audience: 'author_only', tags: [], images: [], image_asset_ids: [], revision: 3 })
  await mounted.exposed.value.show(); await settle()
  expect(findAll(mounted.root, target => target.type === 'input')[0].props.value).toBe('旧标题')
  expect(button('仅自己可见')).toBeUndefined()
  tap(button('保存')); await settle()
  expect(communityApi.update).toHaveBeenCalledWith('school', 'post', expect.objectContaining({ audience: 'author_only', title: '旧标题', revision: 3 }))
  mounted.unmount()
})

it('does not let an old public edit draft publish a currently private post', async () => {
  const { mounted, button, communityApi } = setup({ edit: true, draft: { content: '恢复正文', audience: 'public', revision: 3, ...tagState.publishTagDraft(tagState.emptyPublishTags()) } })
  communityApi.post.mockResolvedValueOnce({ author_id: 'account', title: '', content: '私密正文', audience: 'author_only', tags: [], images: [], image_asset_ids: [], revision: 3 })
  await mounted.exposed.value.show(); await settle()
  tap(button('保存')); await settle()
  expect(communityApi.update).toHaveBeenCalledWith('school', 'post', expect.objectContaining({ audience: 'author_only', content: '恢复正文' }))
  mounted.unmount()
})
