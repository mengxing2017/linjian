<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { directMessagesApi, type Conversation } from './api'
import { session } from '../identity/session'
import { credentials } from '../../app/credentials'
import { scopeKey } from '../school-context/context'
import { navigate, handlePageError } from '../../shared/use-page'
import CommunityUserAvatar from '../community/CommunityUserAvatar.vue'
import PageStatus from '../../shared/PageStatus.vue'
import { createVisiblePoll } from './poll'
import { directMessageSummary } from './summary'
import { displayDenied } from '../../shared/display-snapshots'
const rows = ref<Conversation[]>([]), error = ref(''), busy = ref(false), loaded = ref(false)
const next = ref<string | null>(null)
let visible = false, generation = 0
const scope = () => `${credentials.revision}:${scopeKey()}:${session.user?.id}:${session.user?.bound_school_id}`
async function load(append = false) {
  if (!visible || busy.value || (append && !next.value)) return
  const turn = generation, key = scope()
  busy.value = true; error.value = ''
  try {
    const value = await directMessagesApi.list(append ? next.value ?? undefined : undefined)
    if (!visible || turn !== generation || key !== scope()) return
    const items = append ? [...rows.value, ...value.items] : value.items
    rows.value = [...new Map(items.map(item => [item.id, item])).values()].slice(-60)
    next.value = value.next_cursor; loaded.value = true
    void directMessageSummary.invalidate()
  } catch (cause) {
    if (visible && turn === generation && key === scope()) {
      if (displayDenied(cause)) clearRows()
      error.value = handlePageError(cause); throw cause
    }
  } finally { if (turn === generation) busy.value = false }
}
const poll = createVisiblePoll(() => load(), 15_000)
function hide() { visible = false; generation++; poll.stop(); busy.value = false }
function clearRows() { rows.value = []; loaded.value = false; next.value = null }
function reset() { hide(); clearRows(); error.value = '' }
function show() { hide(); visible = true; return poll.start() }
watch(scope, reset, { flush: 'sync' })
onUnmounted(reset)
defineExpose({ show, hide, refresh: () => poll.refresh(), loadMore: () => load(true).catch(() => {}) })
</script>
<template>
  <view class="page compact-page">
    <text class="muted">仅支持纯文字。离开小程序后可能无法及时收到提醒。</text>
    <view v-for="item in rows" :key="item.id" class="card conversation" role="button" :aria-label="`与${item.nickname}的会话，${item.unread_count}条未读`" @tap="navigate(`/pages/user/directMessage?id=${encodeURIComponent(item.id)}`)">
      <view v-if="item.kind === 'official'" class="official-avatar">邻间</view><CommunityUserAvatar v-else :source="item.avatar_url" :user="item.target_account_id" :size="80" />
      <view class="conversation-copy"><text class="title">{{ item.nickname }}{{ item.official ? ' · 官方' : item.is_mutual ? ' · 已互关' : '' }}</text><text class="preview">{{ item.preview ?? (item.last_seq ? '部分历史消息已按保留规则清理' : '还没有消息') }}</text><text v-if="!item.can_message" class="muted">当前只读 · 暂不能发送私信</text><text class="muted">{{ item.updated_at.slice(0, 16).replace('T', ' ') }}{{ item.muted ? ' · 免打扰' : '' }}</text></view>
      <text v-if="item.unread_count" class="unread">{{ item.unread_count > 99 ? '99+' : item.unread_count }}</text>
    </view>
    <PageStatus :busy="busy && !loaded" :error="error" @retry="poll.refresh" />
    <view v-if="loaded && !rows.length && !error"><text class="status">互相关注后，可以在这里和同学聊天</text><button @tap="navigate('/pages/user/directMessageRelations?kind=mutual')">查看互关的人</button></view>
    <button v-if="next" :disabled="busy" @tap="load(true).catch(() => {})">加载更多会话</button>
    <button v-if="rows.length >= 60" @tap="poll.refresh">返回最新会话</button>
  </view>
</template>
<style scoped>
.conversation { display: flex; align-items: center; gap: 20rpx; }
.conversation-copy { min-width: 0; flex: 1; }
.conversation-copy .title { font-size: 30rpx; margin: 0 0 8rpx; }
.preview { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #6b7280; }
.unread { background: #bf2938; color: #fff; border-radius: 24rpx; padding: 4rpx 12rpx; }
.official-avatar { width: 80rpx; height: 80rpx; background: #177d69; color: #fff; display: flex; align-items: center; justify-content: center; border-radius: 50%; }
</style>
