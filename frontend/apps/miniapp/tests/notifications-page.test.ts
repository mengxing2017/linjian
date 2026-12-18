import { schoolChangeNotice } from '../src/features/community/school-change-notice'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import * as notificationList from '../src/features/community/notification-list'
import * as notificationScreen from '../src/features/community/notification-screen'
import * as notificationTargets from '../src/features/community/notification-target'
import * as pageWindow from '../src/shared/page-window'
import { iconPath } from '../src/shared/icons'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
async function settle() {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}
const school = '00000000-0000-4000-8000-000000000001'
const post = '00000000-0000-4000-8000-000000000003'
function setup(kind = 'comment', readAt: string | null = null) {
  const communityApi = {
    notifications: vi.fn().mockResolvedValue({ items: [{ id: 'notice', kind, object_id: 'comment-id', target_post_id: post, school_id: school, created_at: '2026-11-24T02:30:00Z', read_at: readAt }], page: { has_more: false } }),
    read: vi.fn().mockResolvedValue(null),
    readAll: vi.fn().mockResolvedValue(null),
    remove: vi.fn().mockResolvedValue(null),
  }
  const summary = { state: reactive({ error: '', count: 1 as number | undefined }), refresh: vi.fn().mockResolvedValue(undefined), invalidate: vi.fn().mockResolvedValue(undefined) }
  const requireSchool = vi.fn().mockResolvedValue(true)
  const stop = vi.fn(), pageScrollTo = vi.fn(), showToast = vi.fn()
  const showModal = vi.fn()
  const showActionSheet = vi.fn()
  const credentials = { revision: 1 }
  const openPage = vi.fn().mockResolvedValue(undefined)
  const context = { id: school, school: { id: school, theme_primary: '#FFFFFF', theme_text_color: '#FFFFFF' } }
  const session = { user: { id: 'account', bound_school_id: school } }
  let scopeChanged = () => {}
  vi.stubGlobal('uni', { pageScrollTo, showToast, showModal, showActionSheet })
  const screen = component(new URL('../src/features/community/Notifications.vue', import.meta.url), {
    '../../shared/AppIcon.vue': { default: component(new URL('../src/shared/AppIcon.vue', import.meta.url), { './icons': { iconPath } }) },
    '../../shared/PageWindow.vue': { default: component(new URL('../src/shared/PageWindow.vue', import.meta.url), { './page-window': pageWindow }) },
    './api': { accountNotificationsApi: communityApi },
    '../school-context/context': {
      schoolContext: context,
      requireSchool, scopeKey: () => context.id, onScopeChange: (callback: () => void) => { scopeChanged = callback; return stop },
    },
    '../identity/session': { session },
    '../../app/navigation': { openPage },
    '../../app/credentials': { credentials },
    './notification-target': notificationTargets,
    './school-change-notice': { schoolChangeNotice },
    '../school-context/branding': {
      defaultTheme: { theme_primary: '#6A5AF9', theme_text_color: '#FFFFFF' },
      themeColor: (value: string, fallback: string) => value || fallback,
    },
    '../../shared/use-page': { handlePageError: (error: Error) => error.message },
    './notification-state': { notificationSummary: summary },
    './notification-list': notificationList,
    './notification-screen': notificationScreen,
  })
  return { mounted: mount(screen), communityApi, summary, requireSchool, stop, pageScrollTo, openPage, showToast, showModal, showActionSheet, credentials, context, session, changeScope: () => scopeChanged() }
}

it('reveals deletion on a horizontal swipe and requires confirmation', async () => {
  const { mounted, communityApi, openPage, showModal } = setup()
  await mounted.exposed.value.show()
  await settle()
  const row = findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-row'))[0]
  const move = (clientX: number, clientY: number) => ({ touches: [{ clientX, clientY }] })
  const dispatch = (name: string, event?: ReturnType<typeof move>) => (row.props[name] as (event?: ReturnType<typeof move>) => void)(event)
  const deleteButtons = () => findAll(mounted.root, target => target.props['aria-label'] === '删除此条通知')
  dispatch('onTouchstart', move(100, 0))
  dispatch('onTouchmove', move(90, 70))
  dispatch('onTouchend')
  await settle()
  expect(deleteButtons()).toHaveLength(0)
  dispatch('onTouchstart', move(100, 0))
  dispatch('onTouchmove', move(35, 0))
  dispatch('onTouchend')
  tap(row)
  await settle()
  expect(openPage).not.toHaveBeenCalled()
  expect(deleteButtons()).toHaveLength(1)
  dispatch('onTouchstart', move(35, 0))
  dispatch('onTouchmove', move(100, 0))
  dispatch('onTouchend')
  await settle()
  expect(deleteButtons()).toHaveLength(0)
  dispatch('onTouchstart', move(100, 0))
  dispatch('onTouchmove', move(35, 0))
  dispatch('onTouchend')
  await settle()
  tap(deleteButtons()[0])
  expect(communityApi.remove).not.toHaveBeenCalled()
  communityApi.notifications.mockResolvedValue({ items: [], page: { has_more: false } })
  showModal.mock.lastCall![0].success({ confirm: true })
  await settle()
  expect(communityApi.remove).toHaveBeenCalledExactlyOnceWith('notice')
})

it.each(['more', 'long press'])('opens the deletion menu via %s and supports cancellation', async entry => {
  const { mounted, communityApi, showActionSheet, showModal, openPage } = setup()
  await mounted.exposed.value.show()
  await settle()
  const row = findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-row'))[0]
  if (entry === 'more') tap(findAll(mounted.root, target => target.props['aria-label'] === '此条通知的更多操作')[0])
  else (row.props.onLongpress as () => void)()
  expect(showActionSheet.mock.lastCall![0].itemList).toEqual(['删除'])
  showActionSheet.mock.lastCall![0].success({ tapIndex: 0 })
  await settle()
  expect(showModal).toHaveBeenCalledOnce()
  showModal.mock.lastCall![0].success({ confirm: false })
  await settle()
  expect(communityApi.remove).not.toHaveBeenCalled()
  expect(communityApi.read).not.toHaveBeenCalled()
  expect(openPage).not.toHaveBeenCalled()
})

it('uses class-only component selectors for notification actions', () => {
  const source = readFileSync(new URL('../src/features/community/Notifications.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).not.toMatch(/(?:^|[,{\s])button(?:[\s.#:\[]|$)/m)
  expect(styles).not.toMatch(/\[disabled\]/)
  expect(styles).toContain('.notification-read-all.notification-disabled')
  expect(styles).toContain('.notification-read.notification-disabled')
  expect(styles).toContain('.notification-open.notification-disabled')
})

it('confirms the all-category scope, supports cancellation and revalidates after one bulk request', async () => {
  const { mounted, communityApi, summary, showModal } = setup()
  await mounted.exposed.value.show()
  await settle()
  const button = () => findAll(mounted.root, target => target.props['aria-label'] === '标记全部已读')[0]
  expect(findAll(mounted.root, target => target.props.class === 'notification-heading')).toHaveLength(0)
  expect(button()).toBeTruthy()
  expect(text(mounted.root)).toContain('所有分类未读 1 条')
  expect(text(button())).toBe('全部标为已读')
  tap(button())
  await settle()
  tap(button())
  expect(showModal).toHaveBeenCalledOnce()
  expect(showModal.mock.lastCall![0].title).toBe('将所有分类消息标为已读？')
  expect(showModal.mock.lastCall![0].confirmText).toBe('标为已读')
  expect(showModal.mock.lastCall![0].content).toContain('包含未加载的消息')
  showModal.mock.lastCall![0].success({ confirm: false })
  await settle()
  expect(communityApi.readAll).not.toHaveBeenCalled()
  tap(button())
  showModal.mock.lastCall![0].success({ confirm: true })
  await settle(); await settle()
  expect(communityApi.readAll).toHaveBeenCalledOnce()
  expect(summary.invalidate).toHaveBeenCalledOnce()
  expect(communityApi.notifications).toHaveBeenCalledTimes(2)
  expect(text(mounted.root)).toContain('已标记全部可见消息为已读')
  expect(summary.state.count).toBe(1)
  mounted.unmount()
})

it.each([false, true])('places bulk management after loaded messages and before pagination with hasMore=%s', async hasMore => {
  const { mounted, communityApi } = setup()
  communityApi.notifications.mockResolvedValueOnce({ items: [
    { id: 'first', kind: 'comment', school_id: school, created_at: '', read_at: null },
    { id: 'last', kind: 'follow', school_id: school, created_at: '', read_at: null },
  ], page: { has_more: hasMore } })
  await mounted.exposed.value.show()
  await settle()
  const nodes = findAll(mounted.root, () => true)
  const rows = findAll(mounted.root, target => String(target.props.class).includes('notification-row'))
  const management = findAll(mounted.root, target => target.props.class === 'notification-management')
  const summary = findAll(mounted.root, target => target.props.class === 'notification-summary')[0]
  const button = findAll(mounted.root, target => target.props['aria-label'] === '标记全部已读')
  const pagination = findAll(mounted.root, target => target.type === (hasMore ? 'button' : 'view') && text(target) === (hasMore ? '更多消息' : '没有更多消息了'))[0]
  expect(findAll(mounted.root, target => target.props.class === 'notification-toolbar')).toHaveLength(0)
  expect(management).toHaveLength(1)
  expect(button).toHaveLength(1)
  expect(summary.parent).toBe(management[0])
  expect(button[0].parent).toBe(management[0])
  expect(findAll(mounted.root, target => target.props.role === 'tablist')).toHaveLength(0)
  expect(nodes.indexOf(rows.at(-1)!)).toBeLessThan(nodes.indexOf(management[0]))
  expect(pagination).toBeTruthy()
  expect(nodes.indexOf(management[0])).toBeLessThan(nodes.indexOf(pagination))
  mounted.unmount()
})

it('disables unknown totals, hides known zero totals and permits unread items when the summary fails', async () => {
  const { mounted, summary } = setup()
  await mounted.exposed.value.show()
  const button = () => findAll(mounted.root, target => target.props['aria-label'] === '标记全部已读')[0]
  summary.state.count = undefined
  await settle()
  expect(button().props.disabled).toBe(true)
  expect(String(button().props.class)).toContain('notification-disabled')
  expect(text(mounted.root)).toContain('未读数量加载中…')
  expect(text(mounted.root)).not.toContain('暂无未读消息')
  summary.state.count = 0
  await settle()
  expect(button()).toBeUndefined()
  expect(text(mounted.root)).toContain('暂无未读消息')
  summary.state.error = 'offline'
  await settle()
  expect(button().props.disabled).toBe(false)
  expect(String(button().props.class)).not.toContain('notification-disabled')
  expect(text(mounted.root)).toContain('未读数量暂不可用')
  expect(text(mounted.root)).not.toContain('暂无未读消息')
  tap(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))[0])
  await settle()
  expect(button().props.disabled).toBe(true)
  mounted.unmount()
})

it('keeps global bulk management after an empty category and hides it once the global total is zero', async () => {
  const { mounted, communityApi, summary, showModal } = setup()
  await mounted.exposed.value.show()
  communityApi.notifications.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  await mounted.exposed.value.selectCategory('system')
  await settle()
  const nodes = findAll(mounted.root, () => true)
  const empty = findAll(mounted.root, target => target.props.class === 'notification-empty')[0]
  const management = findAll(mounted.root, target => target.props.class === 'notification-management')[0]
  expect(nodes.indexOf(empty)).toBeLessThan(nodes.indexOf(management))
  expect(text(management)).toContain('所有分类未读 1 条')
  tap(findAll(management, target => target.type === 'button')[0])
  expect(showModal.mock.lastCall![0].title).toBe('将所有分类消息标为已读？')
  expect(showModal.mock.lastCall![0].content).toContain('包含未加载的消息')
  showModal.mock.lastCall![0].success({ confirm: false })
  await settle()
  summary.state.count = 0
  await settle()
  expect(findAll(management, target => target.type === 'button')).toHaveLength(0)
  expect(text(management)).toContain('暂无未读消息')
  mounted.unmount()
})

it.each(['write', 'uncertain', 'list', 'summary'])('keeps %s bulk feedback below management without claiming complete success', async failure => {
  const { mounted, communityApi, summary, showModal } = setup()
  await mounted.exposed.value.show()
  if (failure === 'write') communityApi.readAll.mockRejectedValueOnce(Object.assign(new Error('无权操作'), { status: 403 }))
  if (failure === 'uncertain') communityApi.readAll.mockRejectedValueOnce(new Error('offline'))
  if (failure === 'list') communityApi.notifications.mockRejectedValueOnce(new Error('offline'))
  if (failure === 'summary') summary.invalidate.mockImplementationOnce(async () => { summary.state.error = 'offline' })
  tap(findAll(mounted.root, target => target.props['aria-label'] === '标记全部已读')[0])
  showModal.mock.lastCall![0].success({ confirm: true })
  await settle(); await settle()
  const expected = failure === 'write' ? '标记已读失败：无权操作' : failure === 'uncertain' ? '操作结果暂未确认，请刷新查看。' : '已标记，状态更新失败，请刷新。'
  const feedback = findAll(mounted.root, target => target.props.role === (failure === 'write' || failure === 'uncertain' ? 'alert' : 'status') && text(target) === expected)[0]
  const management = findAll(mounted.root, target => target.props.class === 'notification-management')[0]
  const nodes = findAll(mounted.root, () => true)
  expect(management).toBeTruthy()
  expect(feedback).toBeTruthy()
  expect(nodes.indexOf(management)).toBeLessThan(nodes.indexOf(feedback))
  expect(text(mounted.root)).not.toContain('已标记全部可见消息为已读。')
  expect(communityApi.readAll).toHaveBeenCalledOnce()
  mounted.unmount()
})

it.each(['scope', 'credentials', 'hide', 'unmount'])('discards a confirmation after %s changes', async change => {
  const { mounted, communityApi, showModal, credentials, changeScope } = setup()
  await mounted.exposed.value.show()
  await settle()
  tap(findAll(mounted.root, target => target.props['aria-label'] === '标记全部已读')[0])
  if (change === 'scope') changeScope()
  if (change === 'credentials') credentials.revision++
  if (change === 'hide') mounted.exposed.value.hide()
  if (change === 'unmount') mounted.unmount()
  showModal.mock.lastCall![0].success({ confirm: true })
  await settle()
  expect(communityApi.readAll).not.toHaveBeenCalled()
  if (change !== 'unmount') mounted.unmount()
})

it('accepts category selections without rendering nested tabs and retains cached all messages', async () => {
  const { mounted, communityApi, pageScrollTo, stop } = setup()
  await mounted.exposed.value.show()
  await settle()
  expect(findAll(mounted.root, target => target.props.role === 'tablist')).toHaveLength(0)
  expect(text(mounted.root)).toContain('收到评论')
  expect(text(mounted.root)).toContain('未读')
  expect(findAll(mounted.root, target => String(target.props.style).includes('--notification-action-text:#000000'))).toHaveLength(1)
  communityApi.notifications.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  await mounted.exposed.value.selectCategory('system')
  await settle()
  expect(communityApi.notifications).toHaveBeenLastCalledWith(1, { category: 'system' })
  expect(text(mounted.root)).toContain('暂无系统消息')
  expect(text(mounted.root)).not.toContain('收到评论')
  expect(pageScrollTo).toHaveBeenCalledWith({ scrollTop: 0, duration: 0 })
  await mounted.exposed.value.selectCategory('all')
  await settle()
  expect(text(mounted.root)).toContain('收到评论')
  expect(communityApi.notifications).toHaveBeenCalledTimes(2)
  expect(communityApi.read).not.toHaveBeenCalled()
  expect(pageScrollTo).toHaveBeenCalled()
  mounted.unmount()
  expect(stop).toHaveBeenCalledOnce()
})

it('keeps confirmed reads visible when the shared unread summary fails', async () => {
  const { mounted, communityApi, summary, openPage } = setup()
  await mounted.exposed.value.show()
  summary.invalidate.mockImplementationOnce(async () => { summary.state.error = 'offline' })
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '标记已读')[0])
  await settle()
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('notice')
  expect(openPage).not.toHaveBeenCalled()
  expect(text(mounted.root)).toContain('未读数量暂未更新')
  expect(text(mounted.root)).not.toContain('标记已读失败')
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props.class === 'notification-title')[0].props['aria-label']).toBe('已读，收到评论')
  mounted.unmount()
})

const follower = '00000000-0000-4000-8000-000000000004'
const followNotice = { id: 'follow-notice', scope: 'school', kind: 'follow', school_id: school, object_id: follower, follow_actor: { id: follower, nickname: '小林' }, created_at: '', read_at: null }
const nicknameButtons = (root: ReturnType<typeof setup>['mounted']['root']) => findAll(root, target => String(target.props.class).includes('notification-follow-actor'))

it.each(['all', 'follow'] as const)('links the follower nickname in the %s list and keeps the link after reading', async tab => {
  const { mounted, communityApi, openPage, showToast } = setup()
  communityApi.notifications.mockResolvedValue({ items: [followNotice], page: { has_more: false } })
  await mounted.exposed.value.show(false, tab)
  await settle()
  expect(text(mounted.root)).toContain('关注了你')
  expect(text(nicknameButtons(mounted.root)[0])).toContain('小林')
  openPage.mockRejectedValueOnce(new Error('navigation failed'))
  tap(nicknameButtons(mounted.root)[0])
  await settle()
  expect(communityApi.read).not.toHaveBeenCalled()
  expect(showToast).toHaveBeenCalledWith({ title: '页面未能打开，请重试', icon: 'none' })
  tap(nicknameButtons(mounted.root)[0])
  await settle()
  expect(openPage).toHaveBeenLastCalledWith(`/pages/user/home?school=${school}&user=${follower}`)
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('follow-notice')
  tap(nicknameButtons(mounted.root)[0])
  await settle()
  expect(openPage).toHaveBeenCalledTimes(3)
  expect(communityApi.read).toHaveBeenCalledTimes(1)
})

it('keeps unavailable followers readable without exposing a profile link', async () => {
  const { mounted, communityApi, openPage } = setup()
  communityApi.notifications.mockResolvedValue({ items: [{ ...followNotice, follow_actor: null }], page: { has_more: false } })
  await mounted.exposed.value.show()
  await settle()
  expect(text(mounted.root)).toContain('有人关注了你')
  expect(nicknameButtons(mounted.root)).toHaveLength(0)
  tap(findAll(mounted.root, target => target.props['aria-label'] === '将此条消息标记为已读')[0])
  await settle()
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('follow-notice')
  expect(openPage).not.toHaveBeenCalled()
})

it.each(['like', 'comment'])('opens %s with the post target and only marks read after navigation succeeds, even after hide', async kind => {
  const { mounted, communityApi, openPage } = setup(kind)
  await mounted.exposed.value.show()
  await settle()
  let finish!: () => void
  openPage.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const row = findAll(mounted.root, target => target.props.class && String(target.props.class).includes('notification-row'))[0]
  tap(row)
  tap(row)
  expect(openPage).toHaveBeenCalledExactlyOnceWith(`/pages/index/detail?school=${school}&id=${post}${kind === 'comment' ? '&intent=comments' : ''}`)
  expect(communityApi.read).not.toHaveBeenCalled()
  mounted.exposed.value.hide()
  finish()
  await settle()
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('notice')
  await mounted.exposed.value.show()
  await settle()
  tap(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-open'))[0])
  await settle()
  expect(openPage).toHaveBeenCalledTimes(2)
  expect(communityApi.read).toHaveBeenCalledTimes(1)
  mounted.unmount()
})

it('does not mark read after failed navigation and permits retry without blocking on a failed read', async () => {
  const { mounted, communityApi, openPage, showToast } = setup()
  await mounted.exposed.value.show()
  await settle()
  openPage.mockRejectedValueOnce(new Error('navigation failed'))
  const click = () => tap(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-open'))[0])
  click()
  await settle()
  expect(showToast).toHaveBeenCalledWith({ title: '页面未能打开，请重试', icon: 'none' })
  expect(communityApi.read).not.toHaveBeenCalled()
  communityApi.read.mockRejectedValueOnce(new Error('offline'))
  click()
  await settle()
  expect(openPage).toHaveBeenCalledTimes(2)
  expect(text(mounted.root)).toContain('标记已读失败')
  click()
  await settle()
  expect(communityApi.read).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it.each(['scope', 'unmount'])('ignores navigation completion after %s changes', async change => {
  const { mounted, communityApi, openPage, session, changeScope } = setup()
  await mounted.exposed.value.show()
  await settle()
  let finish!: () => void
  openPage.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  tap(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-open'))[0])
  if (change === 'scope') { session.user.id = 'other-account'; changeScope() }
  else mounted.unmount()
  finish()
  await settle()
  expect(communityApi.read).not.toHaveBeenCalled()
  if (change === 'scope') mounted.unmount()
})

it('keeps messages with unavailable targets usable for manual read without guessing object IDs', async () => {
  const { mounted, communityApi, openPage } = setup()
  communityApi.notifications.mockResolvedValueOnce({ items: [{ id: 'notice', kind: 'comment', object_id: post, target_post_id: null, created_at: '', read_at: null }], page: { has_more: false } })
  await mounted.exposed.value.show()
  await settle()
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-open'))).toHaveLength(0)
  expect(text(mounted.root)).toContain('该消息暂无法打开对应帖子')
  expect(openPage).not.toHaveBeenCalled()
  expect(communityApi.read).not.toHaveBeenCalled()
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '标记已读')[0])
  await settle()
  expect(communityApi.read).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('shows one unread indicator and places independent actions in the card footer', async () => {
  const { mounted, communityApi, openPage } = setup()
  await mounted.exposed.value.show()
  await settle()
  const row = findAll(mounted.root, target => String(target.props.class).includes('notification-row'))[0]
  expect(findAll(row, target => target.props.class === 'notification-unread-dot')).toHaveLength(1)
  expect(findAll(row, target => target.props.class === 'notification-state-slot')[0].props['aria-hidden']).toBe('true')
  const title = findAll(row, target => target.props.class === 'notification-title')[0]
  expect(text(title)).toBe('收到评论')
  expect(title.props['aria-label']).toBe('未读，收到评论')
  expect(findAll(row, target => target.props.class === 'notification-read-state')).toHaveLength(0)
  const footer = findAll(row, target => target.props.class === 'notification-footer')[0]
  expect(findAll(footer, target => target.type === 'button')).toHaveLength(2)
  const more = row.children.find(target => target.props['aria-label'] === '此条通知的更多操作')!
  expect(more.type).toBe('button')
  expect(text(more)).toBe('')
  expect(findAll(more, target => target.props.class === 'notification-more-dot')).toHaveLength(3)
  const button = findAll(footer, target => String(target.props.class).split(' ').includes('notification-read'))[0]
  expect(button.props['aria-label']).toBe('将此条消息标记为已读')
  expect(button.props.size).toBeUndefined()
  tap(button)
  await settle()
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('notice')
  expect(openPage).not.toHaveBeenCalled()
  expect(findAll(row, target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(0)
  expect(findAll(row, target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  expect(findAll(row, target => String(target.props.class).split(' ').includes('notification-open'))).toHaveLength(1)
  mounted.unmount()
})

it.each(['like', 'comment', 'follow', 'moderation'])('renders read %s without a status label or a disabled read action', async kind => {
  const { mounted } = setup(kind, '2026-12-05T00:00:00Z')
  await mounted.exposed.value.show()
  await settle()
  const row = findAll(mounted.root, target => String(target.props.class).includes('notification-row'))[0]
  expect(findAll(row, target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(0)
  expect(findAll(row, target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  expect(text(row)).not.toContain('已读')
  expect(findAll(row, target => target.props.class === 'notification-title')[0].props['aria-label']).toMatch(/^已读，/)
  expect(findAll(row, target => String(target.props.class).split(' ').includes('notification-open'))).toHaveLength(['like', 'comment'].includes(kind) ? 1 : 0)
  expect(findAll(row, target => target.props.class === 'notification-footer')).toHaveLength(['like', 'comment'].includes(kind) ? 1 : 0)
  expect(findAll(row, target => target.props['aria-label'] === '此条通知的更多操作')).toHaveLength(1)
  mounted.unmount()
})

it.each(['follow', 'moderation', 'future_kind'])('keeps unread %s manually actionable without a fake target', async kind => {
  const { mounted, communityApi, openPage } = setup(kind)
  await mounted.exposed.value.show()
  await settle()
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-open'))).toHaveLength(0)
  expect(findAll(mounted.root, target => target.type === 'image')).toHaveLength(1)
  const button = findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))[0]
  tap(button)
  await settle()
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('notice')
  expect(openPage).not.toHaveBeenCalled()
  expect(findAll(mounted.root, target => target.props.class === 'notification-footer')).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props['aria-label'] === '此条通知的更多操作')).toHaveLength(1)
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  mounted.unmount()
})

it('keeps unread indicators until a single write succeeds and blocks duplicate and bulk writes', async () => {
  const { mounted, communityApi, showModal } = setup()
  await mounted.exposed.value.show()
  await settle()
  let finish!: () => void
  communityApi.read.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const readButton = findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))[0]
  tap(readButton)
  tap(readButton)
  await settle()
  expect(communityApi.read).toHaveBeenCalledOnce()
  expect(readButton.props.disabled).toBe(true)
  expect(String(readButton.props.class)).toContain('notification-disabled')
  expect(text(readButton)).toBe('处理中…')
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(1)
  const bulkButton = findAll(mounted.root, target => target.props['aria-label'] === '标记全部已读')[0]
  expect(bulkButton.props.disabled).toBe(true)
  tap(bulkButton)
  expect(showModal).not.toHaveBeenCalled()
  finish()
  await settle()
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  mounted.unmount()
})

it('retains the unread action after failure and only removes it after a successful retry', async () => {
  const { mounted, communityApi, openPage } = setup()
  await mounted.exposed.value.show()
  communityApi.read.mockRejectedValueOnce(new Error('offline'))
  tap(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))[0])
  await settle()
  expect(text(mounted.root)).toContain('标记已读失败：offline')
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(1)
  const retry = findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))[0]
  expect(retry.props.disabled).toBe(false)
  tap(retry)
  await settle()
  expect(communityApi.read).toHaveBeenCalledTimes(2)
  expect(openPage).not.toHaveBeenCalled()
  expect(text(mounted.root)).not.toContain('标记已读失败')
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(0)
  mounted.unmount()
})

it('offers more actions for a read message with no navigation target', async () => {
  const { mounted, communityApi } = setup()
  communityApi.notifications.mockResolvedValueOnce({ items: [{ id: 'notice', kind: 'comment', object_id: post, target_post_id: null, created_at: '', read_at: '2026-12-05T00:00:00Z' }], page: { has_more: false } })
  await mounted.exposed.value.show()
  await settle()
  expect(text(mounted.root)).toContain('该消息暂无法打开对应帖子')
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-open'))).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props.class === 'notification-footer')).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props['aria-label'] === '此条通知的更多操作')).toHaveLength(1)
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  mounted.unmount()
})

it('updates only the acknowledged card while leaving other unread actions and targets available', async () => {
  const { mounted, communityApi } = setup()
  communityApi.notifications.mockResolvedValueOnce({ items: [
    { id: 'first', kind: 'comment', object_id: post, target_post_id: post, school_id: school, created_at: '', read_at: null },
    { id: 'second', kind: 'like', object_id: post, target_post_id: post, school_id: school, created_at: '', read_at: null },
  ], page: { has_more: false } })
  await mounted.exposed.value.show()
  await settle()
  const rows = findAll(mounted.root, target => String(target.props.class).includes('notification-row'))
  tap(findAll(rows[0], target => String(target.props.class).split(' ').includes('notification-read'))[0])
  await settle()
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('first')
  expect(findAll(rows[0], target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(0)
  expect(findAll(rows[0], target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  expect(findAll(rows[0], target => String(target.props.class).split(' ').includes('notification-open'))).toHaveLength(1)
  expect(findAll(rows[1], target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(1)
  expect(findAll(rows[1], target => target.props.class === 'notification-unread-dot')).toHaveLength(1)
  expect(findAll(rows[1], target => target.props.class === 'notification-title')[0].props['aria-label']).toBe('未读，收到点赞')
  mounted.unmount()
})

it('keeps bulk changes pending until server revalidation and does not zero the shared summary', async () => {
  const { mounted, communityApi, summary, showModal } = setup()
  await mounted.exposed.value.show()
  await settle()
  let finish!: () => void
  communityApi.readAll.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  communityApi.notifications.mockResolvedValueOnce({ items: [{ id: 'notice', kind: 'comment', object_id: post, target_post_id: post, school_id: school, created_at: '', read_at: '2026-12-05T00:00:00Z' }], page: { has_more: false } })
  const bulkButton = findAll(mounted.root, target => target.props['aria-label'] === '标记全部已读')[0]
  tap(bulkButton)
  showModal.mock.lastCall![0].success({ confirm: true })
  await settle()
  expect(text(bulkButton)).toBe('处理中…')
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(1)
  const readButton = findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))[0]
  const openButton = findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-open'))[0]
  expect(readButton.props.disabled).toBe(true)
  expect(String(readButton.props.class)).toContain('notification-disabled')
  expect(openButton.props.disabled).toBe(true)
  expect(String(openButton.props.class)).toContain('notification-disabled')
  expect(summary.invalidate).not.toHaveBeenCalled()
  finish()
  await settle(); await settle()
  expect(communityApi.readAll).toHaveBeenCalledOnce()
  expect(summary.invalidate).toHaveBeenCalledOnce()
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('notification-read'))).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props.class === 'notification-unread-dot')).toHaveLength(0)
  expect(summary.state.count).toBe(1)
  expect(text(mounted.root)).toContain('所有分类未读 1 条')
  mounted.unmount()
})

it('loads account results without school preparation and never navigates them to a post', async () => {
  const { mounted, context, session, requireSchool, communityApi, openPage } = setup('school_change_result')
  context.id = ''
  session.user.bound_school_id = ''
  communityApi.notifications.mockResolvedValueOnce({ items: [{ id: 'notice', kind: 'school_change_result', school_id: null, object_id: 'request', read_at: null, created_at: '2026-12-03T00:00:00Z', payload: { version: 1, request_id: 'request', status: 'approved', to_school_name: '目标学校', to_school_id: school, reason_code: 'verified_target_school', closed_at: '2026-12-03T00:00:00Z' } }], page: { has_more: false } } as never)
  await mounted.exposed.value.show()
  await settle()
  expect(requireSchool).not.toHaveBeenCalled()
  expect(communityApi.notifications).toHaveBeenCalledExactlyOnceWith(1, {})
  expect(text(mounted.root)).toContain('换校申请已通过')
  expect(text(mounted.root)).toContain('目标学校')
  expect(text(mounted.root)).not.toContain('查看帖子')
  expect(text(mounted.root)).not.toContain('查看评论')
  tap(findAll(mounted.root, node => String(node.props.class).includes('notification-row'))[0])
  expect(openPage).not.toHaveBeenCalled()
  expect(communityApi.read).not.toHaveBeenCalled()
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '标记已读')[0])
  await settle()
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith('notice')
  expect(text(mounted.root)).toContain('你申请更换至「目标学校」的请求已通过。当前学校和权限以重新登录后的信息为准。')
  expect(findAll(mounted.root, node => node.props.class === 'notification-read')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.props.class === 'notification-unread-dot')).toHaveLength(0)
  mounted.unmount()
})
