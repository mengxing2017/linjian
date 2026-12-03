import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import * as notificationList from '../src/features/community/notification-list'
import { notificationTarget } from '../src/features/community/notification-target'
import * as pageWindow from '../src/shared/page-window'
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
function setup(kind = 'comment') {
  const communityApi = {
    notifications: vi.fn().mockResolvedValue({ items: [{ id: 'notice', kind, object_id: 'comment-id', target_post_id: post, school_id: school, created_at: '2026-11-24T02:30:00Z', read_at: null }], page: { has_more: false } }),
    read: vi.fn().mockResolvedValue(null),
  }
  const summary = { state: { error: '' }, refresh: vi.fn().mockResolvedValue(undefined), invalidate: vi.fn().mockResolvedValue(undefined) }
  const requireSchool = vi.fn().mockResolvedValue(true)
  const stop = vi.fn(), pageScrollTo = vi.fn(), showToast = vi.fn()
  const openPage = vi.fn().mockResolvedValue(undefined)
  const context = { id: school, school: { id: school, theme_primary: '#FFFFFF', theme_text_color: '#FFFFFF' } }
  const session = { user: { id: 'account' } }
  let scopeChanged = () => {}
  vi.stubGlobal('uni', { pageScrollTo, showToast })
  const screen = component(new URL('../src/features/community/Notifications.vue', import.meta.url), {
    '../../shared/PageWindow.vue': { default: component(new URL('../src/shared/PageWindow.vue', import.meta.url), { './page-window': pageWindow }) },
    './api': { communityApi },
    '../school-context/context': {
      schoolContext: context,
      requireSchool, scopeKey: () => context.id, onScopeChange: (callback: () => void) => { scopeChanged = callback; return stop },
    },
    '../identity/session': { session },
    '../../app/navigation': { openPage },
    './notification-target': { notificationTarget },
    '../school-context/branding': {
      defaultTheme: { theme_primary: '#6A5AF9', theme_text_color: '#FFFFFF' },
      themeColor: (value: string, fallback: string) => value || fallback,
    },
    '../../shared/use-page': { handlePageError: (error: Error) => error.message },
    './notification-state': { notificationSummary: summary },
    './notification-list': notificationList,
  })
  return { mounted: mount(screen), communityApi, summary, requireSchool, stop, pageScrollTo, openPage, showToast, context, session, changeScope: () => scopeChanged() }
}

it('renders five usable tabs, switches to the correct empty state and retains cached all messages', async () => {
  const { mounted, communityApi, pageScrollTo, stop } = setup()
  await mounted.exposed.value.show()
  await settle()
  expect(findAll(mounted.root, target => target.type === 'button' && String(target.props.id).startsWith('notification-tab-'))).toHaveLength(5)
  expect(text(mounted.root)).toContain('收到评论')
  expect(text(mounted.root)).toContain('未读')
  expect(findAll(mounted.root, target => target.props['aria-label'] === '全部，已选中')).toHaveLength(1)
  expect(findAll(mounted.root, target => String(target.props.style).includes('--notification-tab-text:#000000'))).toHaveLength(1)
  communityApi.notifications.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  tap(findAll(mounted.root, target => target.props.id === 'notification-tab-moderation')[0])
  await settle()
  expect(communityApi.notifications).toHaveBeenLastCalledWith(school, 1, { kind: 'moderation' })
  expect(text(mounted.root)).toContain('暂无审核结果通知')
  expect(text(mounted.root)).not.toContain('收到评论')
  expect(pageScrollTo).toHaveBeenCalledWith({ scrollTop: 0, duration: 0 })
  tap(findAll(mounted.root, target => target.props.id === 'notification-tab-all')[0])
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
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith(school, 'notice')
  expect(openPage).not.toHaveBeenCalled()
  expect(text(mounted.root)).toContain('未读数量暂未更新')
  expect(text(mounted.root)).not.toContain('标记已读失败')
  expect(findAll(mounted.root, target => target.type === 'button' && text(target) === '已读')[0].props.disabled).toBe(true)
  mounted.unmount()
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
  expect(communityApi.read).toHaveBeenCalledExactlyOnceWith(school, 'notice')
  await mounted.exposed.value.show()
  await settle()
  tap(findAll(mounted.root, target => target.props.class === 'notification-open')[0])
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
  const click = () => tap(findAll(mounted.root, target => target.props.class === 'notification-open')[0])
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
  tap(findAll(mounted.root, target => target.props.class === 'notification-open')[0])
  if (change === 'scope') { session.user.id = 'other-account'; changeScope() }
  else mounted.unmount()
  finish()
  await settle()
  expect(communityApi.read).not.toHaveBeenCalled()
  if (change === 'scope') mounted.unmount()
})

it('keeps messages with unavailable targets usable for manual read without guessing object IDs', async () => {
  const { mounted, communityApi, openPage, showToast } = setup()
  communityApi.notifications.mockResolvedValueOnce({ items: [{ id: 'notice', kind: 'comment', object_id: post, target_post_id: null, created_at: '', read_at: null }], page: { has_more: false } })
  await mounted.exposed.value.show()
  await settle()
  tap(findAll(mounted.root, target => target.props.class === 'notification-open')[0])
  expect(showToast).toHaveBeenCalledWith({ title: '该消息暂无法打开对应帖子', icon: 'none' })
  expect(openPage).not.toHaveBeenCalled()
  expect(communityApi.read).not.toHaveBeenCalled()
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '标记已读')[0])
  await settle()
  expect(communityApi.read).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('retries failed school preparation and does not start requests after hiding during preparation', async () => {
  const { mounted, requireSchool, communityApi, summary } = setup()
  requireSchool.mockRejectedValueOnce(new Error('学校加载失败'))
  await mounted.exposed.value.show()
  await settle()
  expect(text(mounted.root)).toContain('学校加载失败')
  expect(communityApi.notifications).not.toHaveBeenCalled()
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '重试')[0])
  await settle()
  expect(communityApi.notifications).toHaveBeenCalledOnce()
  expect(summary.refresh).toHaveBeenLastCalledWith(true)
  let finish!: (value: boolean) => void
  requireSchool.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve }))
  const show = mounted.exposed.value.show()
  mounted.exposed.value.hide()
  finish(true)
  await show
  expect(communityApi.notifications).toHaveBeenCalledOnce()
  requireSchool.mockRejectedValueOnce(new Error('返回时学校加载失败'))
  await mounted.exposed.value.show()
  await settle()
  expect(text(mounted.root)).toContain('返回时学校加载失败')
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '重试')[0])
  await settle()
  expect(communityApi.notifications).toHaveBeenCalledTimes(2)
  mounted.unmount()
})
