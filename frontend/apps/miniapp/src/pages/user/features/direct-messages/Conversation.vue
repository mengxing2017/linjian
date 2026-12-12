<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { directMessagesApi, normalizeMessageText, type Conversation, type DirectMessage, type MessageDraft } from '../../../../features/direct-messages/api'
import { session } from '../../../../features/identity/session'
import { credentials } from '../../../../app/credentials'
import { scopeKey } from '../../../../features/school-context/context'
import { handlePageError, confirm } from '../../../../shared/use-page'
import { createSubmissionKeys } from '../school-changes/submission'
import { createVisiblePoll } from '../../../../features/direct-messages/poll'
import { directMessageSummary } from '../../../../features/direct-messages/summary'
import PageStatus from '../../../../shared/PageStatus.vue'
const props = defineProps<{ id: string }>()
const value = ref<Conversation>(), rows = ref<DirectMessage[]>([]), draft = ref(''), failed = ref<MessageDraft>(), error = ref(''), busy = ref(false), sending = ref(false), more = ref(false), scrollTarget = ref(''), hasNew = ref(false)
const count = computed(() => Array.from(draft.value).length)
const readingHistory = ref(false)
let keyForDraft = createSubmissionKeys()
const scope = () => `${credentials.revision}:${scopeKey()}:${session.user?.id}:${props.id}`
let visible = false, generation = 0, newest = 0
function inaccessible(cause: unknown) { return !!cause && typeof cause === 'object' && 'status' in cause && [401, 403, 404].includes(Number(cause.status)) }
function clear() { value.value = undefined; rows.value = []; draft.value = ''; failed.value = undefined; newest = 0; more.value = false; hasNew.value = false; readingHistory.value = false; keyForDraft = createSubmissionKeys() }
async function load(older = false) {
  if (!visible || busy.value || (older && !more.value)) return
  const turn = generation, key = scope()
  busy.value = true
  try {
    const options = older ? { before: rows.value[0]?.seq } : newest ? { after: newest } : undefined
    const result = await directMessagesApi.messages(props.id, options)
    if (!visible || turn !== generation || key !== scope()) return
    value.value = result.conversation; error.value = ''
    if (older || !newest) more.value = result.has_more
    if (newest && !older && result.items.length) hasNew.value = true
    if (older) readingHistory.value = true
    if (older || !readingHistory.value) {
      rows.value = [...new Map([...rows.value, ...result.items].map(item => [item.id, item])).values()].sort((first, second) => first.seq - second.seq)
      if (rows.value.length > 90) { rows.value = older ? rows.value.slice(0, 90) : rows.value.slice(-90); more.value = true }
    }
    if (!older && result.items.length) newest = Math.max(newest, ...result.items.map(item => item.seq))
  } catch (cause) {
    if (visible && turn === generation && key === scope()) { if (inaccessible(cause)) clear(); error.value = handlePageError(cause); throw cause }
  } finally { if (turn === generation) busy.value = false }
}
const poll = createVisiblePoll(() => load(), 5_000)
async function readLatest() {
  const seq = rows.value[rows.value.length - 1]?.seq
  const turn = generation, key = scope()
  if (!visible || !seq || !value.value) return
  try {
    await directMessagesApi.read(props.id, seq)
    if (visible && turn === generation && key === scope()) { hasNew.value = false; void directMessageSummary.invalidate() }
  } catch (cause) { if (visible && turn === generation && key === scope()) error.value = handlePageError(cause) }
}
async function latest() {
  if (!visible) return
  const turn = generation
  if (readingHistory.value) {
    readingHistory.value = false; rows.value = []; newest = 0
    try { await load() } catch { return }
  }
  scrollTarget.value = ''
  await nextTick()
  if (!visible || turn !== generation) return
  scrollTarget.value = `direct-message-${rows.value[rows.value.length - 1]?.seq ?? ''}`
  await nextTick()
  if (visible && turn === generation) await readLatest()
}
async function send(retry = false) {
  if (!visible || sending.value || !value.value || (!value.value.can_message && !retry)) return
  const turn = generation, key = scope()
  let outgoing: MessageDraft
  try {
    const text = retry && failed.value ? failed.value.text : normalizeMessageText(draft.value)
    outgoing = retry && failed.value ? failed.value : { text, client_message_id: keyForDraft({ conversation: props.id, text }) }
  } catch (cause) { error.value = handlePageError(cause); return }
  sending.value = true; error.value = ''
  try {
    const result = await directMessagesApi.send(props.id, outgoing)
    if (!visible || turn !== generation || key !== scope()) return
    rows.value = [...new Map([...rows.value, result].map(item => [item.id, item])).values()].sort((first, second) => first.seq - second.seq).slice(-90)
    failed.value = undefined
    if (draft.value.replace(/\r\n/g, '\n').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '') === outgoing.text) draft.value = ''
    keyForDraft = createSubmissionKeys()
    await latest()
    await load()
  } catch (cause) {
    if (visible && turn === generation && key === scope()) {
      if (inaccessible(cause) && Number((cause as { status: number }).status) !== 403) clear()
      else { failed.value = outgoing; if (value.value) value.value.can_message = false }
      error.value = handlePageError(cause)
      void poll.refresh()
    }
  } finally { if (turn === generation) sending.value = false }
}
async function mute() {
  if (!value.value || !visible) return
  const turn = generation, key = scope(), muted = !value.value.muted
  try { await directMessagesApi.preferences(props.id, muted); if (visible && turn === generation && key === scope() && value.value) { value.value.muted = muted; void directMessageSummary.invalidate() } }
  catch (cause) { if (visible && turn === generation && key === scope()) error.value = handlePageError(cause) }
}
async function block() {
  const active = value.value
  if (!active || active.kind !== 'peer' || !active.school_id || !visible) return
  const turn = generation, key = scope()
  if (!await confirm(active.blocked_by_me ? '解除本人设置的私信屏蔽？不会自动回关。' : '屏蔽私信后双方都不能继续发送，关注关系不变。')) return
  if (!visible || turn !== generation || key !== scope()) return
  try { await directMessagesApi.block(active.school_id, active.target_account_id, !active.blocked_by_me); if (visible && turn === generation && key === scope()) await load() }
  catch (cause) { if (visible && turn === generation && key === scope()) error.value = handlePageError(cause) }
}
async function report(item: DirectMessage) {
  if (!visible || !item.text) return
  const turn = generation, key = scope()
  const reason = await new Promise<string | undefined>(resolve => uni.showModal({ title: '举报这条私信', content: '仅提交所选消息及前后最多各两条作为审核证据。', editable: true, placeholderText: '填写举报原因（最多500字）', success: result => resolve(result.confirm ? result.content : undefined), fail: () => resolve(undefined) }))
  if (!visible || turn !== generation || key !== scope() || !reason?.trim()) return
  try { await directMessagesApi.report(item.id, reason.trim()); if (visible && turn === generation && key === scope()) uni.showToast({ title: '举报已受理', icon: 'none' }) }
  catch (cause) { if (visible && turn === generation && key === scope()) error.value = handlePageError(cause) }
}
function hide() { visible = false; generation++; poll.stop(); clear(); busy.value = false; sending.value = false }
function show() { hide(); visible = true; return poll.start() }
watch(scope, hide, { flush: 'sync' })
onUnmounted(hide)
defineExpose({ show, hide, refresh: () => poll.refresh() })
</script>
<template>
  <view class="page direct-conversation">
    <view v-if="value" class="conversation-heading"><text class="heading">{{ value.nickname }}{{ value.official ? ' · 官方' : '' }}</text><text v-if="value.official" class="official-notice">平台官方联系，可直接回复。不会索要密码、验证码或要求私下转账。</text><text v-else class="muted">{{ value.is_mutual ? '本校同学 · 已互关' : '已不再互相关注，暂不能发送私信' }}</text><view class="row"><button size="mini" @tap="mute">{{ value.muted ? '关闭免打扰' : '免打扰' }}</button><button v-if="value.kind === 'peer'" size="mini" @tap="block">{{ value.blocked_by_me ? '解除私信屏蔽' : '屏蔽私信' }}</button></view></view>
    <text class="muted">纯文字私信。服务端存储；举报仅向获授权审核者开放所选消息及最小上下文。离开小程序后可能无法及时收到提醒。</text>
    <scroll-view scroll-y class="timeline" :scroll-into-view="scrollTarget" @scrolltolower="readLatest">
      <button v-if="more" :disabled="busy" @tap="load(true).catch(() => {})">加载更早消息</button>
      <view v-for="item in rows" :id="`direct-message-${item.seq}`" :key="item.id" class="message" :class="{ mine: item.sender_principal_id === session.user?.id }"><text class="message-sender">{{ item.sender_principal_id === session.user?.id ? '我' : value?.nickname }}{{ value?.official && item.sender_principal_id !== session.user?.id ? ' · 官方' : '' }}</text><text class="message-body">{{ item.text ?? '该消息正文已按保留规则清理' }}</text><text class="muted">{{ item.created_at.slice(0, 16).replace('T', ' ') }}</text><button v-if="item.text && item.sender_principal_id !== session.user?.id" size="mini" class="text-action lj-button--plain" :aria-label="`举报第${item.seq}条消息`" @tap="report(item)">举报</button></view>
    </scroll-view>
    <button v-if="rows.length" @tap="latest">{{ hasNew ? '有新消息 · 查看最新并标为已读' : '查看最新并标为已读' }}</button>
    <PageStatus :busy="busy" :error="error" @retry="poll.refresh" />
    <view v-if="failed" class="card"><text class="message-body">未确认发送：{{ failed.text }}</text><button :disabled="sending" @tap="send(true)">使用原发送标识重试</button></view>
    <text v-if="value && !value.can_message" class="status">{{ value.message_disabled_reason === 'mutual_follow_required' ? '已不再互相关注，暂不能发送私信' : '当前无法发送私信' }}</text>
    <textarea v-model="draft" class="input" :maxlength="2000" :disabled="sending || !value?.can_message" placeholder="输入纯文字，不支持图片、文件或语音" :auto-height="true" />
    <text class="muted">{{ count }}/1000</text><button :disabled="sending || !value?.can_message || !count || count > 1000" @tap="send()">{{ sending ? '发送中…' : '发送' }}</button>
  </view>
</template>
<style scoped>
.heading { font-size: 34rpx; overflow-wrap: anywhere; }
.official-notice { display: block; color: #17624e; background: #ecf7f1; padding: 20rpx; border-radius: 12rpx; }
.timeline { height: 48vh; }
.message { padding: 20rpx; margin: 20rpx 0; background: #fff; border-radius: 16rpx; }
.message.mine { background: #e5f5eb; }
.message-sender { color: #4b5563; font-size: 24rpx; }
.message-body { display: block; white-space: pre-wrap; word-break: break-all; line-height: 1.7; }
textarea.input { min-height: 88rpx; max-height: 250rpx; }
</style>
