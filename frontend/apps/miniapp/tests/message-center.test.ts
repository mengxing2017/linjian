import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineAsyncComponent, defineComponent, h, nextTick, reactive, ref } from 'vue'
import * as notificationList from '../src/features/community/notification-list'
import * as notificationScreen from '../src/features/community/notification-screen'
import * as notificationTargets from '../src/features/community/notification-target'
import { schoolChangeNotice } from '../src/features/community/school-change-notice'
import { notificationBadge } from '../src/features/community/notification-summary'
import { messageTopbarLayout } from '../src/features/direct-messages/topbar-layout'
import * as pageWindow from '../src/shared/page-window'
import { component, findAll, mount, tap, text } from './support/vue-component'

const cleanups: (() => void)[] = []
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals() })
async function settle() {
  for (let pass = 0; pass < 12; pass++) { await Promise.resolve(); await nextTick() }
}
function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>(complete => { resolve = complete })
  return { promise, resolve }
}
function setup(options: { delayedDirect?: boolean; delayedNotifications?: boolean; notificationRefUnavailable?: boolean; width?: number; fontSize?: number } = {}) {
  const school = 'school'
  const session = reactive({ user: { id: 'account', bound_school_id: school } as { id: string; bound_school_id: string } | null })
  const credentials = reactive({ revision: 1 })
  const context = reactive({ id: school, generation: 0, school: undefined })
  const listeners = new Set<() => void>()
  const schoolModule = {
    schoolContext: context, scopeKey: () => `${context.generation}:${context.id}`,
    onScopeChange: (callback: () => void) => { listeners.add(callback); return () => listeners.delete(callback) },
  }
  const api = {
    notifications: vi.fn().mockResolvedValue({ items: [{ id: 'notice', kind: 'follow', read_at: null, created_at: '', school_id: school }], page: { has_more: false } }),
    read: vi.fn().mockResolvedValue(null), readAll: vi.fn().mockResolvedValue(null),
  }
  const summary = { state: reactive({ count: 3 as number | undefined, error: '' }), refresh: vi.fn().mockResolvedValue(undefined), invalidate: vi.fn().mockResolvedValue(undefined) }
  const directSummary = { state: reactive({ count: 2 as number | undefined, error: '' }) }
  const errors = { handlePageError: (error: Error) => error.message }
  const notifications = component(new URL('../src/features/community/Notifications.vue', import.meta.url), {
    '../../shared/AppIcon.vue': { default: { render: () => null } },
    '../../shared/PageWindow.vue': { default: component(new URL('../src/shared/PageWindow.vue', import.meta.url), { './page-window': pageWindow }) },
    './api': { accountNotificationsApi: api }, '../identity/session': { session },
    './notification-screen': notificationScreen,
    '../../app/credentials': { credentials }, '../school-context/context': schoolModule,
    '../../app/navigation': { openPage: vi.fn() }, './notification-target': notificationTargets,
    './school-change-notice': { schoolChangeNotice },
    '../school-context/branding': { defaultTheme: { theme_primary: '#246653', theme_text_color: '#FFFFFF' }, themeColor: (value: string, fallback: string) => value || fallback },
    '../../shared/use-page': errors, './notification-state': { notificationSummary: summary }, './notification-list': notificationList,
  })
  const direct = { show: vi.fn().mockResolvedValue(undefined), hide: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined), loadMore: vi.fn().mockResolvedValue(undefined) }
  const conversations = defineComponent({ setup(_props, { expose }) { expose(direct); return () => null } })
  const ready = deferred<typeof conversations>()
  const notificationsReady = deferred<typeof notifications>()
  const notificationComponent = options.notificationRefUnavailable
    ? defineComponent({ setup: () => () => h(notifications) })
    : notifications
  const showActionSheet = vi.fn(), showToast = vi.fn(), pageScrollTo = vi.fn()
  const enabled = ref(true)
  vi.stubGlobal('uni', { showActionSheet, showToast, pageScrollTo, showModal: vi.fn() })
  const center = component(new URL('../src/features/direct-messages/MessageCenter.vue', import.meta.url), {
    '../community/Notifications.vue': { default: options.delayedNotifications ? defineAsyncComponent({ loader: () => notificationsReady.promise, delay: 0 }) : notificationComponent },
    './Conversations.vue': { default: options.delayedDirect ? defineAsyncComponent({ loader: () => ready.promise, delay: 0 }) : conversations },
    '../community/notification-state': { notificationSummary: summary }, './summary': { directMessageSummary: directSummary },
    '../community/notification-list': notificationList, '../school-context/context': schoolModule,
    '../community/notification-screen': notificationScreen,
    '../community/notification-summary': { notificationBadge },
    '../school-context/branding': { defaultTheme: { theme_primary: '#246653' }, themeColor: (value: string, fallback: string) => value || fallback },
    '../identity/session': { session }, '../../app/credentials': { credentials }, '../../shared/use-page': errors,
    './topbar-layout': { messageTopbarLayout },
    './availability': { directMessageAvailability: { enabled, refresh: vi.fn() } },
  })
  const mounted = mount(center, { topbar: messageTopbarLayout({ windowWidth: options.width ?? 375 }, undefined, options.fontSize) })
  cleanups.push(mounted.unmount)
  const select = (label: string) => tap(findAll(mounted.root, node => node.props.role === 'tab' && String(node.props['aria-label']).startsWith(label))[0])
  const filter = () => {
    tap(findAll(mounted.root, node => node.props.class === 'message-filter')[0])
    return showActionSheet.mock.lastCall![0]
  }
  return { ...mounted, api, summary, directSummary, direct, session, credentials, context, showActionSheet, showToast, select, filter, enabled, ready: () => ready.resolve(conversations), notificationsReady: () => notificationsReady.resolve(notifications) }
}

it('loads notifications when the child mounts without an exposed component reference', async () => {
  const page = setup({ notificationRefUnavailable: true })
  page.enabled.value = false
  await page.exposed.value.show(); await settle()
  expect(page.api.notifications).toHaveBeenCalledExactlyOnceWith(1, {})
  expect(text(page.root)).toContain('有人关注了你')
  expect(text(page.root)).not.toContain('正在准备通知')
})

it('removes private messages and returns to notifications when the switch closes', async () => {
  const page = setup()
  await page.exposed.value.show()
  await settle()
  page.select('私信')
  await settle()
  page.enabled.value = false
  await settle()
  expect(findAll(page.root, node => node.props.role === 'tab').map(node => node.props.id)).toEqual(['message-center-notifications'])
  expect(page.direct.hide).toHaveBeenCalled()
})

it('loads all notifications on entry and again after returning from direct messages', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  expect(page.api.notifications).toHaveBeenCalledExactlyOnceWith(1, {})
  expect(text(page.root)).toContain('有人关注了你')
  page.select('私信'); await settle()
  expect(page.direct.show).toHaveBeenCalledOnce()
  page.select('通知'); await settle()
  expect(page.api.notifications).toHaveBeenCalledTimes(2)
  expect(page.api.notifications).toHaveBeenLastCalledWith(1, {})
  expect(text(page.root)).toContain('有人关注了你')
  expect(page.direct.hide).toHaveBeenCalled()
})

it('activates a delayed child once its ref is ready without requiring another tab selection', async () => {
  const page = setup({ delayedDirect: true })
  await page.exposed.value.show(); await settle()
  page.select('私信'); await settle()
  expect(page.direct.show).not.toHaveBeenCalled()
  page.ready(); await settle()
  expect(page.direct.show).toHaveBeenCalledOnce()
})

it('never activates a delayed child after it was hidden', async () => {
  const page = setup({ delayedDirect: true })
  await page.exposed.value.show(); await settle()
  page.select('私信'); await settle()
  page.exposed.value.hide()
  page.ready(); await settle()
  expect(page.direct.show).not.toHaveBeenCalled()
  await page.exposed.value.show(); await settle()
  expect(page.direct.show).toHaveBeenCalledOnce()
})

it('loads notifications when their initial ref arrives after show and displays preparation meanwhile', async () => {
  const page = setup({ delayedNotifications: true })
  await page.exposed.value.show(); await settle()
  expect(page.api.notifications).not.toHaveBeenCalled()
  expect(text(page.root)).toContain('正在准备通知')
  expect(text(page.root)).not.toContain('暂时没有消息')
  page.notificationsReady(); await settle()
  expect(page.api.notifications).toHaveBeenCalledExactlyOnceWith(1, {})
  expect(text(page.root)).toContain('有人关注了你')
  expect(text(page.root)).not.toContain('正在准备通知')
})

it('uses class-only selectors for message tabs and filters', () => {
  const source = readFileSync(new URL('../src/features/direct-messages/MessageCenter.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).not.toMatch(/(?:^|[,{\s])button(?:[\s.#:\[]|$)/m)
  expect(styles).toContain('.message-center .message-tab')
  expect(styles).toContain('.message-center .message-filter')
})

it('uses class-only component selectors for message navigation controls', () => {
  const source = readFileSync(new URL('../src/features/direct-messages/MessageCenter.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).not.toMatch(/(?:^|[,{\s])button(?:[\s.#:\[]|$)/m)
  expect(styles).toContain('.message-center .message-tab')
  expect(styles).toContain('.message-center .message-filter')
})

it('keeps a single partition tablist and hides the category control for direct messages', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  expect(findAll(page.root, node => node.props.role === 'tablist')).toHaveLength(1)
  expect(findAll(page.root, node => node.props.role === 'tab')).toHaveLength(2)
  expect(findAll(page.root, node => node.props.class === 'message-filter')).toHaveLength(1)
  expect(text(findAll(page.root, node => node.props.class === 'message-filter')[0])).toBe('全部⌄')
  expect(text(page.root)).not.toContain('私信提醒')
  page.select('私信'); await settle()
  expect(findAll(page.root, node => node.props.class === 'message-filter')).toHaveLength(0)
  expect(findAll(page.root, node => node.props['aria-label'] === '标记全部已读')).toHaveLength(0)
})

it('restores the selected category before its only reload when returning from direct messages', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  expect(page.filter().itemList).toEqual(['全部通知（当前）', '评论', '点赞', '关注', '系统'])
  page.showActionSheet.mock.lastCall![0].success({ tapIndex: 1 }); await settle()
  expect(page.api.notifications).toHaveBeenLastCalledWith(1, { kind: 'comment' })
  expect(text(findAll(page.root, node => node.props.class === 'message-filter')[0])).toBe('评论⌄')
  page.select('私信'); await settle()
  page.select('通知'); await settle()
  expect(page.api.notifications).toHaveBeenCalledTimes(3)
  expect(page.api.notifications).toHaveBeenLastCalledWith(1, { kind: 'comment' })
  expect(page.api.read).not.toHaveBeenCalled()
  expect(page.api.readAll).not.toHaveBeenCalled()
})

it('filters system notifications through category=system and ignores repeated or invalid selections', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.filter().success({ tapIndex: 0 }); await settle()
  expect(page.api.notifications).toHaveBeenCalledOnce()
  page.filter().success({ tapIndex: 99 }); await settle()
  expect(page.api.notifications).toHaveBeenCalledOnce()
  page.filter().success({ tapIndex: 4 }); await settle()
  expect(page.api.notifications).toHaveBeenCalledTimes(2)
  expect(page.api.notifications).toHaveBeenLastCalledWith(1, { category: 'system' })
  expect(page.filter().itemList.at(-1)).toBe('系统（当前）')
})

it.each(['direct', 'hide', 'identity', 'school', 'credentials', 'unmount'])('rejects a late menu selection after %s', async change => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  const menu = page.filter()
  if (change === 'direct') page.select('私信')
  if (change === 'hide') page.exposed.value.hide()
  if (change === 'identity') page.session.user = { id: 'another-account', bound_school_id: 'school' }
  if (change === 'school') page.context.generation++
  if (change === 'credentials') page.credentials.revision++
  if (change === 'unmount') page.unmount()
  await settle()
  const count = page.api.notifications.mock.calls.length
  menu.success({ tapIndex: 1 }); await settle()
  expect(page.api.notifications).toHaveBeenCalledTimes(count)
  expect(page.api.notifications.mock.calls.every(([, filter]) => !filter.kind)).toBe(true)
})

it.each(['identity', 'school', 'credentials'])('resets the controlled category and reloads all notifications after %s changes', async change => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.filter().success({ tapIndex: 1 }); await settle()
  if (change === 'identity') page.session.user = { id: 'another-account', bound_school_id: 'school' }
  if (change === 'school') page.context.generation++
  if (change === 'credentials') page.credentials.revision++
  await settle()
  expect(page.api.notifications).toHaveBeenCalledTimes(3)
  expect(page.api.notifications).toHaveBeenLastCalledWith(1, {})
  expect(text(findAll(page.root, node => node.props.class === 'message-filter')[0])).toBe('全部⌄')
})

it('removes old notifications immediately on logout and does not query without an account', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.session.user = null; await settle()
  expect(text(page.root)).not.toContain('有人关注了你')
  expect(page.api.notifications).toHaveBeenCalledOnce()
})

it('does not activate a delayed partition that was switched away from', async () => {
  const page = setup({ delayedDirect: true })
  await page.exposed.value.show(); await settle()
  page.select('私信'); await settle()
  page.select('通知'); await settle()
  page.ready(); await settle()
  expect(page.direct.show).not.toHaveBeenCalled()
  expect(page.api.notifications).toHaveBeenCalledTimes(2)
})

it('deduplicates rapid selections and sends refresh and pagination only to the active partition', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.select('私信'); page.select('通知'); page.select('私信'); await settle()
  expect(page.direct.show).toHaveBeenCalledOnce()
  expect(page.api.notifications).toHaveBeenCalledOnce()
  await page.exposed.value.refresh()
  await page.exposed.value.loadMore()
  expect(page.direct.refresh).toHaveBeenCalledOnce()
  expect(page.direct.loadMore).toHaveBeenCalledOnce()
  page.exposed.value.hide()
  await page.exposed.value.refresh()
  await page.exposed.value.loadMore()
  expect(page.direct.refresh).toHaveBeenCalledOnce()
  expect(page.direct.loadMore).toHaveBeenCalledOnce()
})

it('queues refresh until a pending partition is ready without double-loading', async () => {
  const page = setup({ delayedDirect: true })
  await page.exposed.value.show(); await settle()
  page.select('私信'); await settle()
  await page.exposed.value.refresh()
  page.ready(); await settle()
  expect(page.direct.show).toHaveBeenCalledExactlyOnceWith(true, undefined)
  expect(page.direct.refresh).not.toHaveBeenCalled()
})

it('retains a category selected before the initial notification ref is ready', async () => {
  const page = setup({ delayedNotifications: true })
  await page.exposed.value.show(); await settle()
  page.filter().success({ tapIndex: 4 }); await settle()
  expect(page.api.notifications).not.toHaveBeenCalled()
  page.notificationsReady(); await settle()
  expect(page.api.notifications).toHaveBeenCalledExactlyOnceWith(1, { category: 'system' })
})

it('ignores an old notification response that arrives after leaving and returning', async () => {
  const page = setup()
  const pending = deferred<{ items: { id: string; kind: string; read_at: null; created_at: string }[]; page: { has_more: boolean } }>()
  page.api.notifications.mockReturnValueOnce(pending.promise)
  const showing = page.exposed.value.show(); await settle()
  page.select('私信'); await settle()
  page.select('通知'); await settle()
  pending.resolve({ items: [{ id: 'old', kind: 'comment', read_at: null, created_at: '' }], page: { has_more: false } })
  await showing; await settle()
  expect(text(page.root)).toContain('有人关注了你')
  expect(text(page.root)).not.toContain('收到评论')
})

it('shows a failed initial load with a direct retry instead of a successful empty state', async () => {
  const page = setup()
  page.api.notifications.mockRejectedValueOnce(new Error('offline'))
  await page.exposed.value.show(); await settle()
  expect(text(page.root)).toContain('offline')
  expect(text(page.root)).not.toContain('暂时没有消息')
  tap(findAll(page.root, node => node.type === 'button' && text(node) === '重试')[0]); await settle()
  expect(page.api.notifications).toHaveBeenCalledTimes(2)
  expect(text(page.root)).toContain('有人关注了你')
})

it('distinguishes a successful empty list from loading or failed summaries', async () => {
  const page = setup()
  page.api.notifications.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  await page.exposed.value.show(); await settle()
  expect(text(page.root)).toContain('暂时没有消息')
  expect(text(page.root)).not.toContain('正在加载')
  page.summary.state.error = 'offline'; await settle()
  expect(findAll(page.root, node => node.props.role === 'tab' && String(node.props['aria-label']).includes('通知，提醒数量暂不可用'))).toHaveLength(1)
})

it('keeps notification content available when its shared summary fails and formats badges without inventing counts', async () => {
  const page = setup()
  page.summary.state.error = 'offline'
  page.directSummary.state.count = 120
  await page.exposed.value.show(); await settle()
  expect(text(page.root)).toContain('有人关注了你')
  const badges = () => findAll(page.root, node => node.props.class === 'message-badge').map(text)
  expect(badges()).toEqual(['99+'])
  page.directSummary.state.count = 0; await settle()
  expect(badges()).toEqual([])
  page.directSummary.state.count = undefined; await settle()
  expect(findAll(page.root, node => node.props.role === 'tab' && String(node.props['aria-label']).includes('私信，提醒数量加载中'))).toHaveLength(1)
})

it('reports an activation error once and lets the user retry', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.direct.show.mockRejectedValueOnce(new Error('activation failed'))
  page.select('私信'); await settle()
  expect(text(page.root)).toContain('activation failed')
  tap(findAll(page.root, node => node.type === 'button' && text(node) === '重试')[0]); await settle()
  expect(page.direct.show).toHaveBeenCalledTimes(2)
  expect(text(page.root)).not.toContain('activation failed')
  expect(page.showToast).not.toHaveBeenCalled()
})

it('places the only partition tablist in the custom header with one matching spacer', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  const header = findAll(page.root, node => node.props.class === 'message-header')[0]
  const toolbar = findAll(header, node => node.props.class === 'message-toolbar')[0]
  expect(header.props.style).toEqual({ paddingTop: '24px' })
  expect(toolbar.props.style).toEqual({ height: '44px', paddingRight: '112px' })
  expect(findAll(header, node => node.props.role === 'tablist')).toHaveLength(1)
  expect(findAll(header, node => node.props.class === 'message-filter')).toHaveLength(1)
  const spacers = findAll(page.root, node => node.props.class === 'message-topbar-spacer')
  expect(spacers).toHaveLength(1)
  expect(spacers[0].props.style).toEqual({ height: '68px' })
  expect(findAll(page.root, node => node.props.class === 'message-filter-row')).toHaveLength(0)
})

it.each([{ width: 320, fontSize: 16 }, { width: 375, fontSize: 24 }, { width: 430, fontSize: 24 }])('keeps tabs in the header and moves only the category control below for %o', async options => {
  const page = setup(options)
  await page.exposed.value.show(); await settle()
  const header = findAll(page.root, node => node.props.class === 'message-header')[0]
  expect(findAll(header, node => node.props.role === 'tab')).toHaveLength(2)
  expect(findAll(header, node => node.props.class === 'message-filter')).toHaveLength(0)
  const filterRow = findAll(page.root, node => node.props.class === 'message-filter-row')[0]
  expect(text(filterRow)).toBe('全部通知⌄')
  page.filter().success({ tapIndex: 4 }); await settle()
  expect(page.api.notifications).toHaveBeenLastCalledWith(1, { category: 'system' })
  page.select('私信'); await settle()
  expect(findAll(page.root, node => node.props.class === 'message-filter-row')).toHaveLength(0)
  expect(findAll(header, node => node.props.role === 'tab')).toHaveLength(2)
})

it('applies new safe-area metrics without reactivating the current list', async () => {
  const page = setup()
  await page.exposed.value.show(); await settle()
  page.props.topbar = messageTopbarLayout({ windowWidth: 320, statusBarHeight: 47 }, undefined, 24)
  await settle()
  const layout = page.props.topbar as ReturnType<typeof messageTopbarLayout>
  expect(findAll(page.root, node => node.props.class === 'message-topbar-spacer')[0].props.style).toEqual({ height: `${layout.totalHeight}px` })
  expect(page.api.notifications).toHaveBeenCalledOnce()
})
