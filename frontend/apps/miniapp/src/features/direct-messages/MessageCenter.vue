<script setup lang="ts">
import { nextTick, ref, onUnmounted } from 'vue'
import Notifications from '../community/Notifications.vue'
import Conversations from './Conversations.vue'
import SelectionTabs from '../../shared/SelectionTabs.vue'
import { notificationSummary } from '../community/notification-state'
import { directMessageSummary } from './summary'
const active = ref<'notifications' | 'direct'>('notifications')
const screen = ref<{ show?: () => void | Promise<void>; hide?: () => void; refresh?: () => void | Promise<void>; loadMore?: () => void | Promise<void> }>()
let visible = false
const tabs = [{ id: 'notifications', label: '通知' }, { id: 'direct', label: '私信' }] as const
async function select(value: 'notifications' | 'direct') {
  if (active.value === value) return
  screen.value?.hide?.(); active.value = value
  await nextTick()
  if (visible) await screen.value?.show?.()
}
function hide() { visible = false; screen.value?.hide?.() }
onUnmounted(hide)
defineExpose({ show: async () => { visible = true; await screen.value?.show?.() }, hide, refresh: () => screen.value?.refresh?.(), loadMore: () => screen.value?.loadMore?.() })
</script>
<template>
  <view>
    <SelectionTabs :items="tabs" :model-value="active" label="消息分区" id-prefix="message-center" @select="select" />
    <text class="muted message-counts">通知未读 {{ notificationSummary.state.count ?? '—' }} · 私信提醒 {{ directMessageSummary.state.count ?? '—' }}</text>
    <Notifications v-if="active === 'notifications'" ref="screen" />
    <Conversations v-else ref="screen" />
  </view>
</template>
<style scoped>.message-counts { padding: 0 28rpx; }</style>
