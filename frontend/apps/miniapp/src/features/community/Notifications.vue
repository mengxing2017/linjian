<script setup lang="ts">
import SelectionTabs from '../../shared/SelectionTabs.vue'
import PageWindow from '../../shared/PageWindow.vue'
import { computed, onUnmounted, ref } from 'vue'
import { accountNotificationsApi } from './api'
import type { Notification } from './api'
import { openPage } from '../../app/navigation'
import { credentials } from '../../app/credentials'
import { notificationTarget } from './notification-target'
import { schoolChangeNotice } from './school-change-notice'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import { defaultTheme, themeColor } from '../school-context/branding'
import { handlePageError } from '../../shared/use-page'
import { notificationSummary } from './notification-state'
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
let confirmationEpoch = 0
const canMarkAll = computed(() => {
  if (confirming.value || state.markingAll || state.readingIds.length) return false
  const summary = notificationSummary.state
  if (!summary.error && summary.count !== undefined) return summary.count > 0
  return !!summary.error && current.value.items.some(item => !item.read_at)
})
const summaryLabel = computed(() => {
  const summary = notificationSummary.state
  if (summary.error) return '未读数量暂不可用'
  if (summary.count === undefined) return '未读数量加载中…'
  return summary.count ? `未读 ${summary.count} 条 · 包含所有分类` : '暂无未读消息'
})
async function markAll() {
  if (!visible || disposed || !canMarkAll.value) return
  const active = scope(), turn = confirmationEpoch
  if (!active) return
  confirming.value = true
  try {
    const confirmed = await new Promise<boolean>(resolve => uni.showModal({
      title: '标记全部已读？',
      content: '将当前账号可见的所有分类消息标记为已读，包含未加载的消息。消息不会删除。处理范围以服务端执行时为准。',
      cancelText: '取消', confirmText: '标记已读',
      success: result => resolve(result.confirm),
      fail: () => resolve(false),
    }))
    if (confirmed && visible && !disposed && turn === confirmationEpoch && active.key === scope()?.key) await board.readAll()
  } finally {
    if (turn === confirmationEpoch) confirming.value = false
  }
}
let openingEpoch = 0
const stop = onScopeChange(() => { openingEpoch++; confirmationEpoch++; opening.value = false; confirming.value = false; board.reset() })
onUnmounted(() => { stop(); board.dispose() })
const activeLabel = computed(() => notificationTabs.find(tab => tab.id === state.activeTab)!)
const selectedStyle = computed(() => {
  const school = schoolContext.school
  const primary = themeColor(school?.theme_primary, defaultTheme.theme_primary)
  const foreground = notificationForeground(primary, themeColor(school?.theme_text_color, defaultTheme.theme_text_color))
  return `--notification-tab-text:${foreground};--notification-action-text:${notificationForeground('#FFFFFF', primary)}`
})
function select(tab: NotificationTab) {
  if (tab === state.activeTab) return
  void board.select(tab)
  uni.pageScrollTo({ scrollTop: 0, duration: 0 })
}
const labels: Record<string, string> = {
  like: '收到点赞', comment: '收到评论', follow: '有人关注了你', moderation: '审核结果',
}
let preparation = 0, disposed = false
let visible = false
const preparing = ref(false)
async function open(item: Notification) {
  const active = scope()
  if (!visible || disposed || opening.value || state.markingAll || !active || !current.value.items.includes(item)) return
  if (item.kind !== 'like' && item.kind !== 'comment') return
  const url = notificationTarget(item, active.school)
  if (!url) {
    uni.showToast({ title: '该消息暂无法打开对应帖子', icon: 'none' })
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
async function show(force = false) {
  visible = true
  const turn = ++preparation
  preparing.value = true
  try {
    const ready = !!session.user
    if (disposed || turn !== preparation) return
    preparing.value = false
    if (ready) await board.show(force)
  } catch (error) {
    if (!disposed && turn === preparation) state.categories[state.activeTab].error = handlePageError(error)
  } finally {
    if (turn === preparation) preparing.value = false
  }
}
onUnmounted(() => { disposed = true; visible = false; openingEpoch++; preparation++ })
defineExpose({
  show,
  hide: () => { visible = false; confirmationEpoch++; confirming.value = false; preparation++; preparing.value = false; board.hide() },
  refresh: () => show(true),
  loadMore: () => board.loadMore(),
})
</script>
<template>
  <view class="page compact-page notifications-page" :style="selectedStyle">
    <view class="notification-toolbar">
      <text class="notification-heading">消息</text>
      <button class="notification-read-all lj-button--text" aria-label="标记全部已读" :disabled="!canMarkAll" @tap="markAll">{{ state.markingAll ? '处理中…' : '全部已读' }}</button>
    </view>
    <view class="notification-summary">{{ summaryLabel }}</view>
    <view v-if="state.markAllError" class="notification-error" role="alert">{{ state.markAllError }}</view>
    <view v-if="state.markAllNotice" class="notification-hint" role="status">{{ state.markAllNotice }}</view>
    <SelectionTabs :items="notificationTabs" :model-value="state.activeTab" label="消息分类" id-prefix="notification-tab" @select="select" />
    <view v-if="state.readError" class="notification-error">标记已读失败：{{ state.readError }}，请重试对应消息。</view>
    <view v-if="state.summaryError" class="notification-hint">未读数量暂未更新，请下拉刷新重试。</view>
    <view v-if="current.loading || preparing" class="notification-hint">正在加载{{ activeLabel.label }}消息…</view>
    <PageWindow :page="current.page" :busy="state.markingAll || current.loading || current.loadingMore" @previous="board.loadPage" />
    <view v-for="item in current.items" :key="item.id" class="notification-row" :class="{ unread: !item.read_at }" @tap="open(item)">
      <view class="notification-copy">
        <view class="notification-title-line">
          <view v-if="!item.read_at" class="notification-unread-dot" />
          <text class="notification-title">{{ schoolChangeNotice(item)?.title || labels[item.kind] || '校园消息' }}</text>
          <text class="notification-read-state">{{ item.read_at ? '已读' : '未读' }}</text>
        </view>
        <text v-if="schoolChangeNotice(item)" class="notification-result">{{ schoolChangeNotice(item)?.body }}</text>
        <text class="notification-time">{{ formatNotificationTime(item.created_at) }}</text>
        <button v-if="item.kind === 'like' || item.kind === 'comment'" class="notification-open" :disabled="opening || state.markingAll" @tap.stop="open(item)">
          {{ item.kind === 'comment' ? '查看评论 ›' : '查看帖子 ›' }}
        </button>
        <text v-if="(item.kind === 'like' || item.kind === 'comment') && !notificationTarget(item, session.user?.bound_school_id ?? '')" class="notification-target-hint">该消息暂无法打开对应帖子</text>
      </view>
      <button class="notification-read lj-button--multiline" size="mini" :disabled="state.markingAll || state.readingIds.includes(item.id) || !!item.read_at" @tap.stop="board.read(item)">
        {{ item.read_at ? '已读' : state.readingIds.includes(item.id) ? '处理中…' : '标记已读' }}
      </button>
    </view>
    <view v-if="current.error" class="notification-error">
      <text>{{ current.error }}</text>
      <button size="mini" @tap="show(true)">重试</button>
    </view>
    <view v-else-if="!current.loading && !preparing && current.loaded && !current.items.length" class="notification-empty">
      <text>{{ activeLabel.empty }}</text>
      <text v-if="state.activeTab === 'all'" class="notification-hint">点赞、评论、关注和系统消息会显示在这里。</text>
    </view>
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
.notification-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 16rpx; }
.notification-heading { font-size: var(--linjian-font-body); font-weight: 600; }
.notification-read-all { min-width: 44px; min-height: 44px; margin: 0; padding: 0 12px; display: flex; align-items: center; justify-content: center; background: transparent; color: var(--notification-action-text); font-size: 14px; line-height: 1.5; }
.notification-read-all::after { border: 0; }
.notification-read-all[disabled] { color: #6b7280; background: transparent; }
.notification-summary { padding-bottom: 16rpx; color: #6b7280; font-size: var(--linjian-font-caption); }
.notification-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8rpx 16rpx; padding: 16rpx 20rpx; margin-bottom: var(--linjian-space-list); border-radius: var(--linjian-radius-card); background: #fff; }
.notification-copy { flex: 1; min-width: 180rpx; overflow-wrap: anywhere; }
.notification-title-line { display: flex; align-items: center; flex-wrap: wrap; gap: 8rpx; }
.notification-title { font-size: var(--linjian-font-body); line-height: 1.5; }
.notification-time, .notification-read-state { font-size: var(--linjian-font-caption); line-height: 1.5; color: #6b7280; }
.notification-result { display: block; margin-top: 12rpx; font-size: var(--linjian-font-body); line-height: 1.6; white-space: pre-wrap; }
.notification-time { display: block; margin-top: 4rpx; }
.notification-open { display: flex; align-items: center; min-height: 44px; margin: 0; padding: 0; background: transparent; color: var(--primary); font-size: 14px; line-height: 20px; text-align: left; border: 0; border-radius: 0; box-shadow: none; }
.notification-open::after { border: 0; }
.notification-target-hint { display: block; color: #6b7280; font-size: var(--linjian-font-caption); }
.notification-unread-dot { width: 12rpx; height: 12rpx; border-radius: 50%; background: var(--primary); flex-shrink: 0; }
.notification-read { min-height: var(--linjian-button-height); min-width: 48px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; line-height: 1.4; margin: 0; }
.unread .notification-title { font-weight: 600; }
.notification-error { padding: 20rpx; color: #b91c1c; font-size: var(--linjian-font-caption); }
.notification-hint, .notification-empty { display: block; padding: 24rpx 0; text-align: center; color: #6b7280; font-size: var(--linjian-font-caption); }
</style>
