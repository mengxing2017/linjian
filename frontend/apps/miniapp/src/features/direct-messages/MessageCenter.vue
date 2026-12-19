<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, onUnmounted, provide, watch } from 'vue'
import Notifications from '../community/Notifications.vue'
import Conversations from './Conversations.vue'
import { notificationSummary } from '../community/notification-state'
import { registerNotificationScreen } from '../community/notification-screen'
import { notificationBadge } from '../community/notification-summary'
import { notificationTabs, notificationForeground, type NotificationTab } from '../community/notification-list'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { defaultTheme, themeColor } from '../school-context/branding'
import { session } from '../identity/session'
import { credentials } from '../../app/credentials'
import { handlePageError } from '../../shared/use-page'
import { directMessageSummary } from './summary'
import { directMessageAvailability } from './availability'
import { messageTopbarLayout, type MessageTopbarLayout } from './topbar-layout'

const props = withDefaults(defineProps<{ topbar?: MessageTopbarLayout }>(), { topbar: () => messageTopbarLayout() })

interface MessageScreen {
  show?: (force?: boolean, category?: NotificationTab) => void | Promise<void>
  hide?: () => void
  refresh?: () => void | Promise<void>
  loadMore?: () => void | Promise<void>
  selectCategory?: (category: NotificationTab) => void | Promise<void>
}
const active = ref<'notifications' | 'direct'>('notifications')
const category = ref<NotificationTab>('all')
const notificationScreen = shallowRef<MessageScreen>()
provide(registerNotificationScreen, registered => {
  notificationScreen.value = registered
  return () => {
    if (notificationScreen.value === registered) notificationScreen.value = undefined
  }
})
const directScreen = shallowRef<MessageScreen>()
const pending = ref(false)
const error = ref('')
const identityScope = computed(() => `${credentials.revision}:${scopeKey()}:${session.user?.id ?? ''}:${session.user?.bound_school_id ?? ''}`)
const navigationStyle = computed(() => `--message-action-color:${notificationForeground('#FFFFFF', themeColor(schoolContext.school?.theme_primary, defaultTheme.theme_primary))};--message-nav-font:${14 * props.topbar.fontScale}px;--message-badge-font:${11 * props.topbar.fontScale}px;--message-touch-height:${props.topbar.touchHeight}px`)
const categoryLabel = computed(() => category.value === 'all' ? '全部通知' : notificationTabs.find(tab => tab.id === category.value)!.label)
const tabs = computed(() => [
  { id: 'notifications' as const, label: '通知', summary: notificationSummary.state },
  ...(directMessageAvailability.enabled.value ? [{ id: 'direct' as const, label: '私信', summary: directMessageSummary.state }] : []),
].map(tab => ({ ...tab, badge: tab.summary.error ? '' : notificationBadge(tab.summary.count), status: tab.summary.error ? '提醒数量暂不可用' : tab.summary.count === undefined ? '提醒数量加载中' : `${tab.summary.count}条提醒` })))
let visible = false, disposed = false, generation = 0, menuEpoch = 0
let activatedGeneration = -1
let activatedScreen: MessageScreen | undefined
let activation: Promise<void> | undefined
let refreshPending = false
const screen = () => active.value === 'notifications' ? notificationScreen.value : directScreen.value
function requestActivation() {
  generation++
  activation = undefined
  error.value = ''
  pending.value = visible && !!session.user
  if (screen()) pending.value = false
}
function tryActivate(): Promise<void> | undefined {
  const target = screen()
  if (!visible || disposed || !session.user || !target?.show) return
  if (activatedGeneration === generation && activatedScreen === target) return activation
  const turn = generation
  activatedGeneration = turn
  activatedScreen = target
  const valid = () => visible && !disposed && turn === generation && target === screen()
  activation = Promise.resolve().then(async () => {
    if (!valid()) return
    pending.value = false
    const force = refreshPending
    refreshPending = false
    await target.show!(force, active.value === 'notifications' ? category.value : undefined)
  }).catch(cause => {
    if (!valid()) return
    const message = handlePageError(cause)
    if (valid()) error.value = message
  })
  return activation
}
watch([notificationScreen, directScreen], () => { void tryActivate() }, { flush: 'post' })
async function select(value: 'notifications' | 'direct') {
  if (active.value === value || (value === 'direct' && !directMessageAvailability.enabled.value)) return
  screen()?.hide?.()
  menuEpoch++
  refreshPending = false
  active.value = value
  requestActivation()
  await nextTick()
  await tryActivate()
  if (visible) uni.pageScrollTo({ scrollTop: 0, duration: 0 })
}
watch(directMessageAvailability.enabled, enabled => {
  if (!enabled && active.value === 'direct') void select('notifications')
}, { flush: 'sync' })
function show() {
  visible = true
  void directMessageAvailability.refresh()
  requestActivation()
  return tryActivate()
}
function hide() {
  visible = false
  menuEpoch++
  refreshPending = false
  requestActivation()
  screen()?.hide?.()
}
async function refresh() {
  if (!visible || disposed) return
  if (pending.value || activatedGeneration !== generation) {
    refreshPending = true
    await tryActivate()
  } else await screen()?.refresh?.()
}
function filter() {
  if (!visible || disposed || active.value !== 'notifications') return
  const turn = ++menuEpoch, scope = identityScope.value
  uni.showActionSheet({
    itemList: notificationTabs.map(tab => `${tab.id === 'all' ? '全部通知' : tab.label}${tab.id === category.value ? '（当前）' : ''}`),
    success: result => {
      if (!visible || disposed || turn !== menuEpoch || scope !== identityScope.value || active.value !== 'notifications') return
      const selected = notificationTabs[result.tapIndex]?.id
      if (!selected || selected === category.value) return
      category.value = selected
      if (!pending.value) void notificationScreen.value?.selectCategory?.(selected)
    },
  })
}
let previousScope = identityScope.value
function resetScope() {
  if (identityScope.value === previousScope) return
  previousScope = identityScope.value
  screen()?.hide?.()
  menuEpoch++
  refreshPending = false
  category.value = 'all'
  requestActivation()
  void nextTick().then(() => tryActivate())
}
watch(identityScope, resetScope, { flush: 'sync' })
const stop = onScopeChange(resetScope)
onUnmounted(() => { hide(); disposed = true; stop() })
defineExpose({ show, hide, refresh, loadMore: () => visible && !pending.value ? screen()?.loadMore?.() : undefined })
</script>
<template>
  <view class="message-center" :style="navigationStyle">
    <view class="message-header" :style="{ paddingTop: `${topbar.statusBarHeight}px` }">
      <view class="message-toolbar" :style="{ height: `${topbar.rowHeight}px`, paddingRight: `${topbar.rightInset}px` }">
        <view class="message-tabs" role="tablist" aria-label="消息分区">
          <button v-for="tab in tabs" :id="`message-center-${tab.id}`" :key="tab.id" class="message-tab" :class="{ 'message-tab-active': active === tab.id }"
            role="tab" :aria-selected="active === tab.id" :aria-controls="`message-panel-${tab.id}`" :aria-label="`${tab.label}，${tab.status}${active === tab.id ? '，已选中' : ''}`" @tap="select(tab.id)">
            <text>{{ tab.label }}</text><text v-if="tab.badge" class="message-badge" aria-hidden="true">{{ tab.badge }}</text>
          </button>
        </view>
        <button v-if="active === 'notifications' && topbar.filterInHeader" class="message-filter" :aria-label="`通知分类，当前${categoryLabel}，点击筛选`" @tap="filter"><text>{{ category === 'all' ? '全部' : categoryLabel }}</text><text aria-hidden="true">⌄</text></button>
      </view>
    </view>
    <view class="message-topbar-spacer" :style="{ height: `${topbar.totalHeight}px` }" aria-hidden="true" />
    <view v-if="active === 'notifications' && !topbar.filterInHeader" class="message-filter-row"><button class="message-filter" :aria-label="`通知分类，当前${categoryLabel}，点击筛选`" @tap="filter"><text>{{ categoryLabel }}</text><text aria-hidden="true">⌄</text></button></view>
    <view v-if="pending" class="message-status" role="status">正在准备{{ active === 'notifications' ? '通知' : '私信' }}…</view>
    <view v-if="error" class="message-status message-error" role="alert"><text>{{ error }}</text><button @tap="show">重试</button></view>
    <view :id="`message-panel-${active}`" role="tabpanel" :aria-labelledby="`message-center-${active}`">
      <Notifications v-if="active === 'notifications'" :key="`notifications:${identityScope}`" />
      <Conversations v-else :key="`direct:${identityScope}`" ref="directScreen" />
    </view>
  </view>
</template>
<style scoped>
.message-header { position: fixed; top: 0; left: 0; right: 0; z-index: 20; background: #fff; }
.message-toolbar { display: flex; align-items: center; gap: 12px; box-sizing: border-box; padding-left: 12px; border-bottom: 1px solid #edf0e9; }
.message-tabs { display: flex; align-items: center; justify-content: flex-start; flex-wrap: wrap; gap: 0 12px; min-width: 0; }
.message-filter-row { display: flex; align-items: center; padding: 0 var(--linjian-space-page); }
.message-center .message-tab, .message-center .message-filter { display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; gap: 6px; min-height: var(--message-touch-height); margin: 0; padding: 0 4px; border: 0; border-radius: 0; background: transparent; color: #667085; font-size: var(--message-nav-font); line-height: 1.5; box-shadow: none; white-space: nowrap; }
.message-center .message-tab::after, .message-center .message-filter::after { border: 0; }
.message-center .message-tab { position: relative; min-width: 44px; padding: 0 4px; }
.message-center .message-tab-active { color: var(--message-action-color); font-weight: 600; }
.message-center .message-tab-active::before { content: ''; position: absolute; bottom: 3px; left: 4px; right: 4px; height: 3px; border-radius: 3px; background: var(--message-action-color); }
.message-center .message-filter { margin-left: auto; flex-shrink: 0; color: var(--message-action-color); }
.message-badge { display: inline-block; padding: 0 5px; border-radius: 12px; background: #fbecea; color: #a43e34; font-size: var(--message-badge-font); line-height: 1.65; font-weight: 400; }
.message-status { padding: 16px var(--linjian-space-page); color: #667085; font-size: 14px; }
.message-error { color: #b91c1c; }
</style>
