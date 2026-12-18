<script setup lang="ts">
import PageWindow from '../../shared/PageWindow.vue'
import AppIcon from '../../shared/AppIcon.vue'
import { computed, inject, onBeforeUnmount, onMounted, onUnmounted, ref } from 'vue'
import { accountNotificationsApi } from './api'
import type { Notification } from './api'
import { openPage } from '../../app/navigation'
import { credentials } from '../../app/credentials'
import { followNotificationTarget, notificationTarget } from './notification-target'
import { schoolChangeNotice } from './school-change-notice'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import { defaultTheme, themeColor } from '../school-context/branding'
import { handlePageError } from '../../shared/use-page'
import { notificationSummary } from './notification-state'
import { registerNotificationScreen } from './notification-screen'
import { createNotificationList, notificationTabs, formatNotificationTime, notificationForeground, type NotificationTab } from './notification-list'

async function refreshSummary(force = false) {
  await notificationSummary.refresh(force)
  if (notificationSummary.state.error) throw new Error(notificationSummary.state.error)
}
const scope = () => session.user ? { key: `${credentials.revision}:${scopeKey()}:${session.user.id}:${session.user.bound_school_id ?? ''}`, school: session.user.bound_school_id ?? '' } : undefined
const board = createNotificationList({
  scope,
  read: (_school, page, filter) => accountNotificationsApi.notifications(page, filter),
  markRead: (_school, id) => accountNotificationsApi.read(id),
  markAllRead: () => accountNotificationsApi.readAll(),
  remove: (_school, id) => accountNotificationsApi.remove(id),
  refreshSummary,
  invalidateSummary: async () => {
    await notificationSummary.invalidate()
    if (notificationSummary.state.error) throw new Error(notificationSummary.state.error)
  },
  failure: handlePageError,
})
const { state, current } = board
const opening = ref(false)
const confirming = ref(false)
const deletingPrompt = ref(false)
const expandedId = ref('')
const rowBusy = computed(() => opening.value || confirming.value || deletingPrompt.value || state.markingAll || !!state.deletingId)
let confirmationEpoch = 0
const showMarkAll = computed(() => confirming.value || state.markingAll || !!notificationSummary.state.error || notificationSummary.state.count !== 0)
const canMarkAll = computed(() => {
  if (rowBusy.value || state.readingIds.length) return false
  const summary = notificationSummary.state
  if (!summary.error && summary.count !== undefined) return summary.count > 0
  return !!summary.error && current.value.items.some(item => !item.read_at)
})
const summaryLabel = computed(() => {
  const summary = notificationSummary.state
  if (summary.error) return '未读数量暂不可用'
  if (summary.count === undefined) return '未读数量加载中…'
  return summary.count ? `所有分类未读 ${summary.count} 条` : '暂无未读消息'
})
async function markAll() {
  if (!visible || disposed || !canMarkAll.value) return
  const active = scope(), turn = confirmationEpoch
  if (!active) return
  resetSwipe()
  confirming.value = true
  try {
    const confirmed = await new Promise<boolean>(resolve => uni.showModal({
      title: '将所有分类消息标为已读？',
      content: '将当前账号可见的所有分类消息标记为已读，包含未加载的消息。消息不会删除。处理范围以服务端执行时为准。',
      cancelText: '取消', confirmText: '标为已读',
      success: result => resolve(result.confirm),
      fail: () => resolve(false),
    }))
    if (confirmed && visible && !disposed && turn === confirmationEpoch && active.key === scope()?.key) await board.readAll()
  } finally {
    if (turn === confirmationEpoch) confirming.value = false
  }
}
let openingEpoch = 0
const stop = onScopeChange(() => { openingEpoch++; resetActions(); opening.value = false; board.reset() })
onUnmounted(() => { stop(); board.dispose() })
const activeLabel = computed(() => notificationTabs.find(tab => tab.id === state.activeTab)!)
const selectedStyle = computed(() => {
  const school = schoolContext.school
  const primary = themeColor(school?.theme_primary, defaultTheme.theme_primary)
  return `--notification-action-text:${notificationForeground('#FFFFFF', primary)}`
})
async function select(tab: NotificationTab) {
  if (!visible || disposed || tab === state.activeTab) return
  resetSwipe()
  const loading = board.select(tab)
  uni.pageScrollTo({ scrollTop: 0, duration: 0 })
  await loading
}
const labels: Record<string, string> = {
  like: '收到点赞', comment: '收到评论', follow: '有人关注了你', moderation: '审核结果',
}
const categoryIcons: Record<string, string> = {
  like: 'like', comment: 'comment', follow: 'person', moderation: 'messages', school_change_result: 'school-change', verification_result: 'messages',
}
let preparation = 0, disposed = false
let visible = false
const preparing = ref(false)
type RowTouch = { touches?: ArrayLike<{ clientX: number; clientY: number }> }
let gesture: { id: string; x: number; y: number; direction?: 'horizontal' | 'vertical'; delta: number } | undefined
let suppressedTap: { id: string; until: number } | undefined

function suppressTap(id: string) { suppressedTap = { id, until: Date.now() + 500 } }
function resetSwipe() {
  if (gesture) suppressTap(gesture.id)
  gesture = undefined
  expandedId.value = ''
}
function resetActions() {
  confirmationEpoch++
  confirming.value = false
  deletingPrompt.value = false
  resetSwipe()
}
function touchStart(id: string, event: RowTouch) {
  if (rowBusy.value) return
  const touches = event.touches
  if (touches?.length !== 1) { resetSwipe(); suppressTap(id); return }
  suppressedTap = undefined
  gesture = { id, x: touches[0].clientX, y: touches[0].clientY, delta: 0 }
}
function touchMove(id: string, event: RowTouch) {
  if (gesture?.id !== id) return
  const touches = event.touches
  if (touches?.length !== 1) { resetSwipe(); return }
  const deltaX = touches[0].clientX - gesture.x
  const deltaY = touches[0].clientY - gesture.y
  if (!gesture.direction && Math.max(Math.abs(deltaX), Math.abs(deltaY)) >= 10) {
    gesture.direction = Math.abs(deltaX) > Math.abs(deltaY) * 1.25 ? 'horizontal' : 'vertical'
    if (gesture.direction === 'vertical') expandedId.value = ''
  }
  gesture.delta = deltaX
}
function touchEnd(id: string) {
  if (gesture?.id !== id) return
  if (gesture.direction) suppressTap(id)
  if (!rowBusy.value && gesture.direction === 'horizontal') {
    if (gesture.delta <= -36) expandedId.value = id
    if (gesture.delta >= 36) expandedId.value = ''
  }
  gesture = undefined
}
function canTapRow(item: Notification) {
  if (!visible || disposed || rowBusy.value || gesture || !current.value.items.includes(item)) return false
  if (suppressedTap?.id === item.id && suppressedTap.until > Date.now()) return false
  if (!expandedId.value) return true
  expandedId.value = ''
  return false
}
function read(item: Notification) {
  if (canTapRow(item)) void board.read(item)
}
async function requestDelete(item: Notification, viaMenu = false) {
  const active = scope(), turn = confirmationEpoch, tab = state.activeTab
  const valid = () => !!active && visible && !disposed && turn === confirmationEpoch && active.key === scope()?.key &&
    tab === state.activeTab && current.value.items.some(row => row.id === item.id)
  if (rowBusy.value || state.readingIds.length || !valid()) return
  deletingPrompt.value = true
  resetSwipe()
  try {
    if (viaMenu) {
      const selected = await new Promise<boolean>(resolve => uni.showActionSheet({
        itemList: ['删除'], itemColor: '#b91c1c', success: result => resolve(result.tapIndex === 0), fail: () => resolve(false),
      }))
      if (!selected || !valid()) return
    }
    const confirmed = await new Promise<boolean>(resolve => uni.showModal({
      title: '删除这条通知？', content: '删除后，这条通知将从该账号的消息列表中移除。',
      cancelText: '取消', confirmText: '删除', confirmColor: '#b91c1c',
      success: result => resolve(result.confirm), fail: () => resolve(false),
    }))
    if (confirmed && valid()) await board.remove(item.id)
  } finally {
    if (turn === confirmationEpoch) deletingPrompt.value = false
  }
}
function longPress(item: Notification) {
  if (gesture?.direction || (suppressedTap?.id === item.id && suppressedTap.until > Date.now())) return
  suppressTap(item.id)
  void requestDelete(item, true)
}
function more(item: Notification) {
  if (canTapRow(item)) void requestDelete(item, true)
}
async function open(item: Notification, follow = false) {
  const active = scope()
  if (!active || !canTapRow(item)) return
  if (!follow && item.kind !== 'like' && item.kind !== 'comment') return
  const url = follow ? followNotificationTarget(item, active.school) : notificationTarget(item, active.school)
  if (!url) {
    if (!follow) uni.showToast({ title: '该消息暂无法打开对应帖子', icon: 'none' })
    return
  }
  const turn = ++openingEpoch
  opening.value = true
  const valid = () => !disposed && turn === openingEpoch && active.key === scope()?.key
  try {
    await openPage(url)
    if (valid()) void board.read(item)
  } catch {
    if (valid()) uni.showToast({ title: '页面未能打开，请重试', icon: 'none' })
  } finally {
    if (valid()) opening.value = false
  }
}
async function show(force = false, category?: NotificationTab) {
  if (force || (category && category !== state.activeTab)) resetSwipe()
  visible = true
  const turn = ++preparation
  preparing.value = true
  try {
    const ready = !!session.user
    if (disposed || turn !== preparation) return
    preparing.value = false
    if (ready) await board.show(force, category)
  } catch (error) {
    if (!disposed && turn === preparation) state.categories[state.activeTab].error = handlePageError(error)
  } finally {
    if (turn === preparation) preparing.value = false
  }
}
onUnmounted(() => { disposed = true; visible = false; openingEpoch++; preparation++ })
const screen = {
  show,
  hide: () => { visible = false; resetActions(); preparation++; preparing.value = false; board.hide() },
  refresh: () => show(true),
  loadMore: () => board.loadMore(),
  selectCategory: select,
}
const register = inject(registerNotificationScreen, undefined)
let unregister: (() => void) | undefined
onMounted(() => { unregister = register?.(screen) })
onBeforeUnmount(() => { unregister?.() })
defineExpose(screen)
</script>
<template>
  <view class="page compact-page notifications-page" :style="selectedStyle" @tap="resetSwipe">
    <view v-if="state.readError" class="notification-error">标记已读失败：{{ state.readError }}，请重试对应消息。</view>
    <view v-if="state.deleteError" class="notification-error" role="status">{{ state.deleteError }}</view>
    <view v-if="state.summaryError" class="notification-hint">未读数量暂未更新，请下拉刷新重试。</view>
    <view v-if="current.loading || preparing" class="notification-hint">正在加载{{ activeLabel.label }}消息…</view>
    <PageWindow :page="current.page" :busy="state.markingAll || current.loading || current.loadingMore" @previous="board.loadPage" />
    <view v-for="item in current.items" :key="item.id" class="notification-swipe" :class="{ 'notification-swipe-open': expandedId === item.id }">
      <button v-if="expandedId === item.id" class="notification-delete" aria-label="删除此条通知" :disabled="rowBusy || !!state.readingIds.length" @tap.stop="requestDelete(item)">删除</button>
      <view class="notification-row" :class="{ unread: !item.read_at }" @tap.stop="open(item)" @longpress="longPress(item)" @touchstart="touchStart(item.id, $event)" @touchmove="touchMove(item.id, $event)" @touchend="touchEnd(item.id)" @touchcancel="resetSwipe">
        <view class="notification-category" :class="`notification-category--${item.kind}`" aria-hidden="true">
          <AppIcon :name="categoryIcons[item.kind] || 'messages'" :size="36" />
        </view>
        <view class="notification-copy">
          <view class="notification-title-line">
            <view class="notification-state-slot" aria-hidden="true"><view v-if="!item.read_at" class="notification-unread-dot" /></view>
            <view v-if="followNotificationTarget(item, session.user?.bound_school_id ?? '')" class="notification-title notification-follow-title">
              <button class="notification-open notification-follow-actor" :class="{ 'notification-disabled': rowBusy }" :disabled="rowBusy" hover-class="notification-action-pressed" :aria-label="`进入${item.follow_actor?.nickname}的个人主页`" @tap.stop="open(item, true)">{{ item.follow_actor?.nickname }}</button>
              <text :aria-label="`${item.read_at ? '已读' : '未读'}，关注了你`">关注了你</text>
            </view>
            <text v-else class="notification-title" :aria-label="`${item.read_at ? '已读' : '未读'}，${schoolChangeNotice(item)?.title || labels[item.kind] || '校园消息'}`">{{ schoolChangeNotice(item)?.title || labels[item.kind] || '校园消息' }}</text>
          </view>
          <text v-if="schoolChangeNotice(item)" class="notification-result">{{ schoolChangeNotice(item)?.body }}</text>
          <text class="notification-time">{{ formatNotificationTime(item.created_at) }}</text>
          <text v-if="(item.kind === 'like' || item.kind === 'comment') && !notificationTarget(item, session.user?.bound_school_id ?? '')" class="notification-target-hint">该消息暂无法打开对应帖子</text>
          <view v-if="!item.read_at || notificationTarget(item, session.user?.bound_school_id ?? '')" class="notification-footer">
            <button v-if="notificationTarget(item, session.user?.bound_school_id ?? '')" class="notification-open" :class="{ 'notification-disabled': rowBusy }" hover-class="notification-action-pressed" :disabled="rowBusy" @tap.stop="open(item)">
              {{ item.kind === 'comment' ? '查看评论 ›' : '查看帖子 ›' }}
            </button>
            <button v-if="!item.read_at" class="notification-read" :class="{ 'notification-disabled': rowBusy || state.readingIds.includes(item.id) }" hover-class="notification-action-pressed" aria-label="将此条消息标记为已读" :disabled="rowBusy || state.readingIds.includes(item.id)" @tap.stop="read(item)">
              {{ state.readingIds.includes(item.id) ? '处理中…' : '标记已读' }}
            </button>
          </view>
        </view>
        <button class="notification-more lj-button--plain" aria-label="此条通知的更多操作" hover-class="notification-action-pressed" :disabled="rowBusy || !!state.readingIds.length" @tap.stop="more(item)">
          <view class="notification-more-dots" aria-hidden="true">
            <view class="notification-more-dot" />
            <view class="notification-more-dot" />
            <view class="notification-more-dot" />
          </view>
        </button>
      </view>
    </view>
    <view v-if="current.error" class="notification-error">
      <text>{{ current.error }}</text>
      <button size="mini" @tap="show(true)">重试</button>
    </view>
    <view v-else-if="!current.loading && !preparing && current.loaded && !current.items.length" class="notification-empty">
      <text>{{ activeLabel.empty }}</text>
      <text v-if="state.activeTab === 'all'" class="notification-hint">点赞、评论、关注和系统消息会显示在这里。</text>
    </view>
    <view class="notification-management">
      <view class="notification-summary" role="status">{{ summaryLabel }}</view>
      <button v-if="showMarkAll" class="notification-read-all" :class="{ 'notification-disabled': !canMarkAll }" hover-class="notification-action-pressed" aria-label="标记全部已读" :disabled="!canMarkAll" @tap="markAll">
        <text>{{ state.markingAll ? '处理中…' : '全部标为已读' }}</text>
      </button>
    </view>
    <view v-if="state.markAllError" class="notification-error" role="alert">{{ state.markAllError }}</view>
    <view v-if="state.markAllNotice" class="notification-hint" role="status">{{ state.markAllNotice }}</view>
    <view v-if="current.appendError" class="notification-error">
      <text>加载失败：{{ current.appendError }}</text>
      <button size="mini" @tap="board.loadMore()">重试</button>
    </view>
    <button class="lj-button--multiline" v-else-if="current.hasMore && !current.stale" :disabled="state.markingAll || current.loadingMore" @tap="board.loadMore()">
      {{ current.loadingMore ? '正在加载…' : current.page % 3 === 0 ? '下一组消息' : '更多消息' }}
    </button>
    <view v-else-if="current.loaded && current.items.length && !current.loading && !current.error" class="notification-hint">没有更多消息了</view>
  </view>
</template>
<style scoped>
.notification-management { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 12px; min-height: 44px; padding: 0 8px; }
.notifications-page .notification-read-all, .notifications-page .notification-read, .notifications-page .notification-open { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; max-width: 100%; margin: 0; padding: 0 8px; border: 0; border-radius: 8px; background: transparent; box-shadow: none; color: #667085; font-size: 14px; font-weight: 400; line-height: 1.5; text-align: left; white-space: normal; overflow-wrap: anywhere; }
.notifications-page .notification-read-all, .notifications-page .notification-open { color: var(--notification-action-text); }
.notifications-page .notification-read { margin-left: auto; }
.notifications-page .notification-read-all::before, .notifications-page .notification-read-all::after, .notifications-page .notification-read::before, .notifications-page .notification-read::after, .notifications-page .notification-open::before, .notifications-page .notification-open::after { border: 0; box-shadow: none; }
.notifications-page .notification-action-pressed { background: #edf2fa; }
.notifications-page .notification-read-all.notification-disabled, .notifications-page .notification-read.notification-disabled, .notifications-page .notification-open.notification-disabled { color: #6b7280; background: transparent; }
.notification-summary { min-width: 0; overflow-wrap: anywhere; color: #6b7280; font-size: var(--linjian-font-caption); }
.notification-swipe { position: relative; overflow: hidden; margin-bottom: 20rpx; border-radius: var(--linjian-radius-card); }
.notification-row { position: relative; display: flex; align-items: flex-start; box-sizing: border-box; gap: 20rpx; min-height: 64px; padding: 20rpx 24rpx; background: #fff; transition: transform 160ms ease-out; }
.notification-swipe-open .notification-row { transform: translateX(-72px); }
.notifications-page .notification-delete { position: absolute; top: 0; right: 0; display: flex; align-items: center; justify-content: center; width: 72px; height: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; background: #b91c1c; color: #fff; font-size: 14px; }
.notifications-page .notification-more { position: absolute; top: 1px; right: 3px; display: flex; align-items: center; justify-content: center; width: 44px; min-width: 44px; height: 44px; min-height: 44px; margin: 0; padding: 0; color: #516175; }
.notification-more-dots { display: flex; gap: 3px; }
.notification-more-dot { width: 3px; height: 3px; border-radius: 50%; background: currentColor; }
.notifications-page .notification-delete::after { border: 0; }
.notification-category { display: flex; align-items: center; justify-content: center; width: 72rpx; height: 72rpx; flex-shrink: 0; border-radius: 22rpx; background: #f1effb; }
.notification-category--comment { background: #eef3ff; }
.notification-category--like { background: #fdf0ef; }
.notification-category--follow { background: #eef5f1; }
.notification-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.notification-title-line, .notification-time, .notification-result, .notification-target-hint { margin-right: 36px; }
.notification-title-line { display: flex; align-items: flex-start; }
.notification-state-slot { display: flex; align-items: center; width: 24rpx; height: 45rpx; flex-shrink: 0; }
.notification-title { min-width: 0; font-size: var(--linjian-font-title); line-height: 1.5; font-weight: 400; }
.notification-follow-title { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8rpx; }
.notifications-page .notification-follow-actor { min-width: 0; min-height: 24px; padding: 0; font-size: inherit; font-weight: inherit; text-decoration: underline; }
.notification-time { display: block; margin-top: 4rpx; margin-left: 24rpx; font-size: var(--linjian-font-meta); line-height: 1.5; color: #667085; }
.notification-result { display: block; margin-top: 8rpx; margin-left: 24rpx; font-size: var(--linjian-font-body); line-height: 1.6; white-space: pre-wrap; }
.notification-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 8rpx; margin-left: 8rpx; }
.notification-target-hint { display: block; margin-top: 8rpx; margin-left: 24rpx; color: #667085; font-size: var(--linjian-font-caption); }
.notification-unread-dot { width: 12rpx; height: 12rpx; border-radius: 50%; background: var(--notification-action-text); flex-shrink: 0; }
.unread .notification-title { font-weight: 600; }
.notification-error { padding: 20rpx; color: #b91c1c; font-size: var(--linjian-font-caption); }
.notification-hint, .notification-empty { display: block; padding: 24rpx 0; text-align: center; color: #6b7280; font-size: var(--linjian-font-caption); }
</style>
