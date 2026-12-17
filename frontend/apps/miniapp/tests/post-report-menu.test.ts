import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineComponent, h, nextTick, ref } from 'vue'
import * as contentDate from '../src/shared/content-date'
import * as postStatus from '../src/features/community/post-status'
import * as postDetail from '../src/pages/index/features/community/use-post-detail'
import * as sharing from '../src/features/community/sharing'
import * as invalidations from '../src/features/community/post-invalidations'
import * as composerLayout from '../src/pages/index/features/community/comment-composer-layout'
import { isPersonallyHidden } from '../src/features/community/api'
import { ContentHiddenError } from '../src/features/community/api/contract'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('keeps the expansion entry for pending-only replies when public reply count is zero', async () => {
  const { mounted, api } = await setup()
  const pending = (id: string) => ({ ...replyFixture(id), audit_status: 'pending', author_id: 'user', content: `待审内容 ${id}` })
  api.commentThreads.mockResolvedValue({ items: [{ id: 'root', school_id: 'school', post_id: 'post', root: null, root_state: 'unavailable', reply_count: 0, has_more_replies: true, replies: [pending('p1'), pending('p2')] }], page: { number: 1, has_more: false } })
  api.commentReplies.mockResolvedValue({ items: [pending('p1'), pending('p2'), pending('p3')], page: { number: 1, size: 30, has_more: false } })
  await mounted.exposed.value.refresh()
  await nextTick()
  const expand = findAll(mounted.root, node => node.type === 'button' && text(node).includes('展开回复'))[0]
  expect(expand).toBeTruthy()
  await tap(expand)
  await nextTick()
  expect(text(mounted.root)).toContain('待审内容 p3')
  mounted.unmount()
})

async function setup(intent = '', comment = '') {
  invalidations.clearPostInvalidations()
  const api = {
    post: vi.fn().mockResolvedValue({ id: 'post', author_id: 'author', title: '帖子', content: '正文', images: [], tags: [], visibility: 'visible', audit_status: 'approved', comment_count: 0, like_count: 0, display_published_at: '2026-12-06T01:50:00Z' }),
    interactionState: vi.fn().mockResolvedValue({ id: 'post', school_id: 'school', liked: false, collected: false, author_followed: false, like_count: 0, comment_count: 0, can_interact: true, can_share: true, visibility: 'visible', audit_status: 'approved' }),
    commentThreads: vi.fn().mockResolvedValue({ items: [], page: { number: 1, has_more: false } }),
    commentReplies: vi.fn().mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } }),
    commentContext: vi.fn().mockRejectedValue(new Error('评论已不可用')),
    report: vi.fn().mockResolvedValue(undefined),
    comment: vi.fn().mockResolvedValue({ audit_status: 'approved' }),
    react: vi.fn().mockResolvedValue(undefined),
    setContentPreference: vi.fn().mockResolvedValue(undefined),
    contentPreference: vi.fn().mockResolvedValue({ disliked: false }),
  }
  const uni = { showActionSheet: vi.fn().mockResolvedValue({ tapIndex: 3 }), setClipboardData: vi.fn(), pageScrollTo: vi.fn((options: { success?: () => void }) => options.success?.()), showToast: vi.fn(), showModal: vi.fn().mockResolvedValue({ confirm: true }) }
  vi.stubGlobal('uni', uni)
  vi.stubGlobal('document', { activeElement: null })
  const blank = defineComponent({ setup: () => () => h('view') })
  const ensure = vi.fn().mockResolvedValue(true)
  const phoneVisible = ref(false)
  const phone = defineComponent({ setup: (_, { expose }) => { expose({ close: () => { phoneVisible.value = false }, open: () => { phoneVisible.value = true }, visible: phoneVisible, ensure }); return () => h('view') } })
  const status = defineComponent({ props: ['error'], setup: props => () => h('text', props.error) })
  const screen = component(new URL('../src/pages/index/features/community/Detail.vue', import.meta.url), {
    '../../../../features/community/post-presentation/post-actions/PostActions.vue': { default: blank },
    './CommentComposer.vue': { default: component(new URL('../src/pages/index/features/community/CommentComposer.vue', import.meta.url), { './comment-composer-layout': composerLayout }) },
    './user-home-navigation': { openUserHome: vi.fn() },
    '../../shared/content-date': contentDate,
    '../../shared/PageWindow.vue': { default: blank },
    '../../shared/AppIcon.vue': { default: blank },
    './AuthorAvatar.vue': { default: blank },
    './CommentItem.vue': { default: component(new URL('../src/pages/index/features/community/CommentItem.vue', import.meta.url), { './api': { isPersonallyHidden }, './user-home-navigation': { openUserHome: vi.fn() }, '../../shared/content-date': contentDate, './AuthorAvatar.vue': { default: blank }, '../../shared/AppIcon.vue': { default: blank } }) },
    '../statistics/activity': { recordPage: vi.fn() },
    './post-status': postStatus,
    './api': { communityApi: api, isPersonallyHidden },
    '../school-context/context': { requireSchool: async () => true, scopeKey: () => 'scope', onScopeChange: () => vi.fn() },
    '../identity/session': { restoreSession: vi.fn(), session: { user: { id: 'user', bound_school_id: 'school' } } },
    '../identity/return-target': { saveReturnTarget: vi.fn(), validPostTarget: () => true },
    '../../shared/use-page': { confirm: vi.fn(), navigate: vi.fn(), handlePageError: (cause: Error) => cause.message },
    './use-post-detail': postDetail,
    './sharing': sharing,
    './post-invalidations': invalidations,
    '../media/files': { invalidateImage: vi.fn() },
    '../media/PostGallery.vue': { default: blank },
    '../../shared/PageStatus.vue': { default: status },
    '../miniapp-users/PhoneBindingPanel.vue': { default: phone },
  })
  const mounted = mount(screen, { school: 'school', id: 'post', intent, comment })
  await mounted.exposed.value.show()
  await nextTick()
  const button = (label: string) => findAll(mounted.root, target => target.type === 'button' && (text(target) === label || target.props['aria-label'] === label))[0]
  async function openReport() {
    tap(button('更多操作'))
    await nextTick()
    await nextTick()
  }
  function reason(value: string) {
    const input = findAll(mounted.root, target => target.type === 'input')[0]
    ;(input.props['onUpdate:modelValue'] as (value: string) => void)(value)
  }
  return { mounted, api, uni, button, openReport, reason, ensure, phoneVisible }
}

it('copies full text with emoji codes on long press and handles failure', async () => {
  const { mounted, api, uni, button } = await setup()
  api.post.mockResolvedValue({ id: 'post', author_id: 'author', title: '标题', content: '  你好😀\n正文  ', images: ['image'], tags: [], visibility: 'visible', audit_status: 'approved', comment_count: 0, like_count: 0 })
  await mounted.exposed.value.refresh(); await nextTick()
  const body = findAll(mounted.root, node => node.props.class === 'body')[0]
  uni.showActionSheet.mockResolvedValueOnce({ tapIndex: 0 })
  ;(body.props.onLongpress as () => void)()
  await nextTick(); await nextTick()
  expect(uni.showActionSheet).toHaveBeenLastCalledWith({ itemList: ['复制正文'] })
  expect(uni.setClipboardData).toHaveBeenCalledWith(expect.objectContaining({ data: '  你好:grinning:\n正文  ' }))
  const options = uni.setClipboardData.mock.calls[0][0] as { fail: () => void }
  options.fail()
  expect(uni.showToast).toHaveBeenCalledWith({ title: '复制失败，请重试', icon: 'none' })
  mounted.exposed.value.hide()
  uni.showToast.mockClear(); options.fail()
  expect(uni.showToast).not.toHaveBeenCalled()
  mounted.unmount()
})

it('does not copy when long press is cancelled or the post changes', async () => {
  const { mounted, uni } = await setup()
  const body = findAll(mounted.root, node => node.props.class === 'body')[0]
  uni.showActionSheet.mockRejectedValueOnce({ errMsg: 'cancel' })
  ;(body.props.onLongpress as () => void)(); await nextTick(); await nextTick()
  expect(uni.setClipboardData).not.toHaveBeenCalled()
  let resolve!: (choice: { tapIndex: number }) => void
  uni.showActionSheet.mockReturnValueOnce(new Promise(done => { resolve = done }))
  ;(body.props.onLongpress as () => void)()
  ;(body.props.onLongpress as () => void)()
  mounted.exposed.value.hide()
  resolve({ tapIndex: 0 }); await nextTick(); await nextTick()
  expect(uni.showActionSheet).toHaveBeenCalledTimes(2)
  expect(uni.setClipboardData).not.toHaveBeenCalled()
  mounted.unmount()
})

it('re-enables more before copying after a long press and can open it again', async () => {
  const { mounted, uni, button } = await setup()
  const body = findAll(mounted.root, node => node.props.class === 'body')[0]
  uni.showActionSheet.mockResolvedValueOnce({ tapIndex: 0 })
  uni.setClipboardData.mockImplementationOnce(() => {
    expect(button('更多操作').props.disabled).toBe(false)
  })
  ;(body.props.onLongpress as () => void)()
  await vi.waitFor(() => expect(uni.setClipboardData).toHaveBeenCalledOnce())
  expect(button('更多操作').props.disabled).toBe(false)
  tap(button('更多操作'))
  await vi.waitFor(() => expect(uni.showActionSheet).toHaveBeenCalledTimes(2))
  expect(uni.showActionSheet.mock.calls[1][0].itemList).toContain('举报')
  mounted.unmount()
})

it('copies visible root and reply comments using emoji codes and rejects stale selections', async () => {
  const { mounted, api, uni } = await setup()
  const root = { ...replyFixture('root'), parent_id: null, content: '根评论😀' }
  const reply = { ...replyFixture('reply'), content: '回复👍' }
  api.commentThreads.mockResolvedValue({ items: [{ id: 'root', school_id: 'school', post_id: 'post', root, reply_count: 1, replies: [reply] }], page: { number: 1, has_more: false } })
  await mounted.exposed.value.refresh(); await nextTick()
  const bodies = () => findAll(mounted.root, node => node.props.class === 'comment-body')
  uni.showActionSheet.mockResolvedValueOnce({ tapIndex: 0 })
  ;(bodies()[0].props.onLongpress as () => void)()
  await vi.waitFor(() => expect(uni.setClipboardData).toHaveBeenCalledOnce())
  expect(uni.showActionSheet).toHaveBeenLastCalledWith({ itemList: ['复制评论'] })
  expect(uni.setClipboardData).toHaveBeenLastCalledWith(expect.objectContaining({ data: '根评论:grinning:' }))
  uni.showActionSheet.mockResolvedValueOnce({ tapIndex: 0 })
  ;(bodies()[1].props.onLongpress as () => void)()
  await vi.waitFor(() => expect(uni.setClipboardData).toHaveBeenCalledTimes(2))
  expect(uni.setClipboardData).toHaveBeenLastCalledWith(expect.objectContaining({ data: '回复:+1:' }))
  let resolve!: (choice: { tapIndex: number }) => void
  uni.showActionSheet.mockReturnValueOnce(new Promise(done => { resolve = done }))
  ;(bodies()[0].props.onLongpress as () => void)()
  mounted.exposed.value.hide()
  resolve({ tapIndex: 0 }); await nextTick(); await nextTick()
  expect(uni.setClipboardData).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('opens the post menu while the long press menu is pending', async () => {
  const { mounted, uni, button } = await setup()
  const body = findAll(mounted.root, node => node.props.class === 'body')[0]
  let resolve!: (choice: { tapIndex: number }) => void
  uni.showActionSheet.mockReturnValueOnce(new Promise(done => { resolve = done }))
  ;(body.props.onLongpress as () => void)(); await nextTick()
  expect(button('更多操作').props.disabled).toBe(false)
  tap(button('更多操作')); await nextTick()
  expect(uni.showActionSheet).toHaveBeenCalledTimes(2)
  expect(uni.showActionSheet.mock.calls[1][0].itemList).not.toContain('复制正文')
  mounted.exposed.value.hide(); resolve({ tapIndex: 0 }); await nextTick()
  mounted.unmount()
})

it('offers recovery only in a hidden posts original detail without showing its content', async () => {
  const { mounted, api } = await setup()
  api.post.mockRejectedValueOnce(new ContentHiddenError('school', 'post', 'post'))
  await mounted.exposed.value.refresh()
  await nextTick()
  expect(text(mounted.root)).toContain('该帖子已被你屏蔽')
  expect(text(mounted.root)).not.toContain('正文')
  const restore = findAll(mounted.root, node => node.type === 'button' && text(node) === '取消不喜欢')[0]
  expect(restore).toBeTruthy()
  await tap(restore)
  for (let turn = 0; turn < 8; turn++) await nextTick()
  expect(api.setContentPreference).toHaveBeenCalledExactlyOnceWith('school', 'post', 'post', false)
  expect(text(mounted.root)).toContain('正文')
  mounted.unmount()
})

it('hides approved status and only displays nonpublic audit labels for the author', async () => {
  const { mounted, api } = await setup()
  expect(text(mounted.root)).not.toContain('已通过审核')
  for (const [audit_status, label] of [['pending', '待审核'], ['rejected', '未通过审核']] as const) {
    api.post.mockResolvedValue({ id: 'post', author_id: 'user', title: '帖子', content: '正文', images: [], tags: [], visibility: 'visible', audit_status, comment_count: 0, like_count: 0 })
    api.interactionState.mockResolvedValue({ id: 'post', school_id: 'school', audit_status, visibility: 'visible', liked: false, collected: false, author_followed: false, like_count: 0, comment_count: 0, can_interact: false, can_share: false })
    await mounted.exposed.value.refresh(); await nextTick()
    expect(text(mounted.root)).toContain(label)
    expect(text(mounted.root)).not.toContain('已通过审核')
  }
  api.post.mockResolvedValue({ id: 'post', author_id: 'other', title: '帖子', content: '正文', images: [], tags: [], visibility: 'visible', audit_status: 'rejected', comment_count: 0, like_count: 0 })
  await mounted.exposed.value.refresh(); await nextTick()
  expect(text(mounted.root)).not.toContain('未通过审核')
  mounted.unmount()
})

it('hides reporting by default and requires choosing it from the post more menu', async () => {
  const { mounted, api, uni, button, openReport } = await setup()
  expect(text(button('更多操作'))).toBe('⋯')
  expect(text(mounted.root)).not.toContain('举报')
  expect(findAll(mounted.root, target => target.type === 'input')).toHaveLength(0)
  await openReport()
  expect(uni.showActionSheet).toHaveBeenCalledWith({ itemList: ['收藏', '关注作者', '不感兴趣（屏蔽这条帖子，仅对你生效）', '举报', '查看发布时间'] })
  expect(text(mounted.root)).toContain('提交举报')
  expect(uni.pageScrollTo).toHaveBeenCalledWith({ selector: '#post-detail-page >>> #post-report-form', duration: 200 })
  expect(api.report).not.toHaveBeenCalled()
  mounted.unmount()
})

it('shows the exact Beijing publication time without entering the reporting flow', async () => {
  const { mounted, uni, button, api } = await setup()
  uni.showActionSheet.mockResolvedValueOnce({ tapIndex: 4 })
  tap(button('更多操作'))
  await nextTick(); await nextTick()
  expect(uni.showModal).toHaveBeenCalledExactlyOnceWith({ title: '发布时间', content: '2026-12-06 09:50（北京时间）', showCancel: false })
  expect(text(mounted.root)).not.toContain('提交举报')
  expect(api.report).not.toHaveBeenCalled()
  mounted.unmount()
})

it('requires a reason and an explicit submission before reporting, then closes the form', async () => {
  const { mounted, api, uni, button, openReport, reason } = await setup()
  await openReport()
  tap(button('提交举报'))
  await nextTick()
  expect(text(mounted.root)).toContain('请填写举报原因')
  expect(api.report).not.toHaveBeenCalled()
  reason('垃圾广告')
  tap(button('提交举报'))
  await nextTick()
  await nextTick()
  expect(api.report).toHaveBeenCalledExactlyOnceWith('school', 'post', '垃圾广告')
  expect(uni.showToast).toHaveBeenCalledWith({ title: '已提交举报', icon: 'none' })
  expect(button('提交举报')).toBeUndefined()
  mounted.unmount()
})

it('allows cancelling the form or the more menu without submitting', async () => {
  const { mounted, api, uni, button, openReport, reason } = await setup()
  await openReport()
  reason('不提交的草稿')
  tap(button('取消'))
  await nextTick()
  expect(button('提交举报')).toBeUndefined()
  uni.showActionSheet.mockRejectedValueOnce({ errMsg: 'showActionSheet:fail cancel' })
  await openReport()
  expect(button('提交举报')).toBeUndefined()
  expect(api.report).not.toHaveBeenCalled()
  await openReport()
  tap(button('提交举报'))
  await nextTick()
  expect(api.report).not.toHaveBeenCalled()
  mounted.unmount()
})

it('retains the form and reason after a failed submission so the user can retry', async () => {
  const { mounted, api, button, openReport, reason } = await setup()
  api.report.mockRejectedValueOnce(new Error('举报提交失败'))
  await openReport()
  reason('垃圾广告')
  tap(button('提交举报'))
  await nextTick()
  await nextTick()
  expect(text(mounted.root)).toContain('举报提交失败')
  expect(button('提交举报')).toBeDefined()
  tap(button('提交举报'))
  await nextTick()
  await nextTick()
  expect(api.report).toHaveBeenLastCalledWith('school', 'post', '垃圾广告')
  expect(button('提交举报')).toBeUndefined()
  mounted.unmount()
})

it.each(['hide', 'change-post'])('ignores stale menu selections after %s', async action => {
  const { mounted, api, uni, button } = await setup()
  let resolve!: (choice: { tapIndex: number }) => void
  uni.showActionSheet.mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  tap(button('更多操作'))
  if (action === 'hide') mounted.exposed.value.hide()
  else { mounted.props.id = 'another-post'; await nextTick() }
  resolve({ tapIndex: 0 })
  await nextTick()
  await nextTick()
  expect(button('提交举报')).toBeUndefined()
  expect(api.report).not.toHaveBeenCalled()
  expect(uni.pageScrollTo).not.toHaveBeenCalled()
  mounted.unmount()
})

it('consumes the comments intent once without opening the editor or asking for phone verification', async () => {
  const { mounted, uni, ensure } = await setup('comments')
  expect(uni.pageScrollTo).toHaveBeenCalledWith(expect.objectContaining({ selector: '#post-detail-page >>> #post-comments' }))
  expect(ensure).not.toHaveBeenCalled()
  const container = () => findAll(mounted.root, target => target.type === 'page-container')[0]
  expect(container().props.show).toBe(false)
  mounted.exposed.value.hide()
  await mounted.exposed.value.show()
  expect(uni.pageScrollTo).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('retains a failed comment draft in the editor and closes it after successful submission', async () => {
  const { mounted, api, button, ensure } = await setup()
  tap(button('写评论'))
  await nextTick(); await nextTick()
  expect(ensure).not.toHaveBeenCalled()
  const container = () => findAll(mounted.root, target => target.type === 'page-container')[0]
  const input = () => findAll(mounted.root, target => target.type === 'textarea')[0]
  expect(container().props.show).toBe(true)
  ;(input().props.onInput as (event: unknown) => void)({ detail: { value: '评论草稿' } })
  await nextTick()
  api.comment.mockRejectedValueOnce(Object.assign(new Error('提交失败'), { status: 400 }))
  tap(button('发送'))
  await vi.waitFor(() => expect(text(mounted.root)).toContain('提交失败'))
  expect(input().props.value).toBe('评论草稿')
  expect(text(mounted.root)).toContain('4/2000')
  expect(ensure).toHaveBeenCalledOnce()
  expect(container().props.show).toBe(true)
  tap(button('发送'))
  await vi.waitFor(() => expect(container().props.show).toBe(false))
  expect(api.comment).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('updates the native draft warning only when the draft changes between empty and nonempty', async () => {
  const enable = vi.fn(), disable = vi.fn()
  vi.stubGlobal('wx', { enableAlertBeforeUnload: enable, disableAlertBeforeUnload: disable })
  const { mounted, button } = await setup()
  tap(button('写评论')); await nextTick()
  const input = () => findAll(mounted.root, node => node.type === 'textarea')[0]
  const type = async (value: string) => { (input().props.onInput as (event: unknown) => void)({ detail: { value } }); await nextTick() }
  await type('评'); await type('评论'); await type('评论内容')
  expect(enable).toHaveBeenCalledOnce()
  await type('  ')
  expect(disable).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('closes the editor after the comment is accepted without waiting for the list refresh', async () => {
  const { mounted, api, button } = await setup()
  let finish!: (value: unknown) => void
  api.interactionState.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  tap(button('写评论')); await nextTick()
  const input = findAll(mounted.root, node => node.type === 'textarea')[0]
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '评论内容' } }); await nextTick()
  tap(button('发送'))
  await vi.waitFor(() => expect(findAll(mounted.root, node => node.type === 'page-container')[0].props.show).toBe(false))
  expect(api.comment).toHaveBeenCalledOnce()
  expect(api.commentThreads).toHaveBeenCalledOnce()
  finish(await api.interactionState.mock.results[0].value)
  mounted.unmount()
})

it('refreshes uncertain results without enabling a blind second send', async () => {
  const { mounted, api, button } = await setup()
  tap(button('写评论')); await nextTick(); await nextTick()
  const input = () => findAll(mounted.root, node => node.type === 'textarea')[0]
  ;(input().props.onInput as (event: unknown) => void)({ detail: { value: '待核对正文' } }); await nextTick()
  api.comment.mockRejectedValueOnce(Object.assign(new Error('服务中断'), { status: 503 }))
  tap(button('发送'))
  await vi.waitFor(() => expect(text(mounted.root)).toContain('发送结果待核对'))
  const reads = api.interactionState.mock.calls.length
  tap(button('刷新评论核对结果'))
  await vi.waitFor(() => expect(api.interactionState.mock.calls.length).toBeGreaterThan(reads))
  expect(button('发送').props.disabled).toBe(true)
  expect(input().props.value).toBe('待核对正文')
  tap(button('发送')); await nextTick()
  expect(api.comment).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('retains an unsent draft after native back and reopening the comment panel', async () => {
  const { mounted, button, api } = await setup()
  tap(button('写评论')); await nextTick(); await nextTick()
  const input = () => findAll(mounted.root, node => node.type === 'textarea')[0]
  const container = () => findAll(mounted.root, node => node.type === 'page-container')[0]
  ;(input().props.onInput as (event: unknown) => void)({ detail: { value: '收起也保留' } }); await nextTick()
  ;(container().props.onBeforeleave as () => void)(); await nextTick()
  expect(container().props.show).toBe(false)
  tap(button('写评论')); await nextTick(); await nextTick()
  expect(container().props.show).toBe(true)
  expect(input().props.value).toBe('收起也保留')
  expect(api.comment).not.toHaveBeenCalled()
  mounted.unmount()
})

it('closes the comment panel without losing its draft when phone verification takes over', async () => {
  const { mounted, button, api, ensure, phoneVisible } = await setup()
  tap(button('写评论')); await nextTick(); await nextTick()
  const input = () => findAll(mounted.root, node => node.type === 'textarea')[0]
  const container = () => findAll(mounted.root, node => node.type === 'page-container')[0]
  ;(input().props.onInput as (event: unknown) => void)({ detail: { value: '验证后再确认' } }); await nextTick()
  ensure.mockImplementationOnce(async () => { phoneVisible.value = true; return false })
  tap(button('发送'))
  await vi.waitFor(() => expect(container().props.show).toBe(false))
  expect(phoneVisible.value).toBe(true)
  expect(input().props.value).toBe('验证后再确认')
  expect(api.comment).not.toHaveBeenCalled()
  mounted.unmount()
})


function replyFixture(id = 'reply') {
  return { id, school_id: 'school', post_id: 'post', author_id: 'other', author_name: '王同学', content: '考试周会延长', parent_id: 'middle', root_id: 'root', revision: 1, visibility: 'visible', audit_status: 'approved', deleted: false, created_at: '', reply_context: { state: 'available', id: 'middle', author_id: 'middle-user', author_name: '张同学', excerpt: '上周是晚上十点' } }
}

it('shows direct reply context under an unavailable root and edits the actual chosen comment', async () => {
  const { mounted, api, button } = await setup()
  api.commentThreads.mockResolvedValue({ items: [{ id: 'root', school_id: 'school', post_id: 'post', root: null, reply_count: 1, replies: [replyFixture()] }], page: { number: 1, has_more: false } })
  await mounted.exposed.value.refresh()
  await nextTick()
  expect(text(mounted.root)).toContain('原评论已不可用')
  expect(text(mounted.root)).toContain('王同学')
  expect(text(mounted.root)).toContain('张同学')
  expect(text(mounted.root)).not.toContain('上周是晚上十点')
  tap(button('回复 张同学，查看引用'))
  await nextTick()
  expect(text(mounted.root)).toContain('上周是晚上十点')
  tap(button('回复'))
  await nextTick(); await nextTick(); await nextTick()
  expect(text(mounted.root)).toContain('回复 @王同学 · 考试周会延长')
  const textarea = findAll(mounted.root, node => node.type === 'textarea')[0]
  ;(textarea.props.onInput as (event: unknown) => void)({ detail: { value: '我的回复草稿' } })
  tap(button('收起'))
  await nextTick()
  tap(button('写评论'))
  await nextTick(); await nextTick(); await nextTick()
  expect(text(mounted.root)).toContain('回复 @王同学 · 考试周会延长')
  tap(button('发送'))
  await nextTick(); await nextTick(); await nextTick()
  expect(api.comment).toHaveBeenCalledWith('school', 'post', '我的回复草稿', 'reply')
  mounted.unmount()
})

it('loads and highlights a bounded comment context before scrolling from a message', async () => {
  const { mounted, api, uni } = await setup()
  api.commentContext.mockResolvedValue({ id: 'target', school_id: 'school', post_id: 'post', root_id: 'root', target_id: 'target', root: null, reply_count: 80, replies: [replyFixture('target')], page: { number: 3, size: 30, has_more: false } })
  mounted.props.intent = 'comments'
  mounted.props.comment = 'target'
  await nextTick()
  await mounted.exposed.value.refresh()
  await nextTick()
  expect(api.commentContext).toHaveBeenCalledExactlyOnceWith('school', 'post', 'target')
  expect(uni.pageScrollTo).toHaveBeenCalledWith(expect.objectContaining({ selector: '#post-detail-page >>> #comment-target' }))
  expect(findAll(mounted.root, node => node.props.id === 'comment-target' && String(node.props.class).includes('highlighted'))).toHaveLength(1)
  expect(api.commentThreads).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('keeps the page-level anchor used to scroll into nested detail components', () => {
  const page = readFileSync(new URL('../src/pages/index/detail.vue', import.meta.url), 'utf8')
  expect(page).toContain('id="post-detail-page"')
})

it('reloads full detail after an invalidation overflow even if its own record was evicted', async () => {
  const { mounted, api } = await setup()
  const calls = api.post.mock.calls.length
  invalidations.invalidatePost('scope:user', 'school', 'post', true)
  for (let index = 0; index < 101; index++) invalidations.invalidatePost('scope:user', 'school', String(index), true)
  await mounted.exposed.value.show()
  expect(api.post).toHaveBeenCalledTimes(calls + 1)
  mounted.unmount()
})
