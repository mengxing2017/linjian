<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onUnmounted, ref, watch } from 'vue'
import { directMessagesApi, normalizeMessageText, type Conversation, type DirectMessage, type MessageDraft } from '../../../../features/direct-messages/api'
import { session } from '../../../../features/identity/session'
import { cachedProfileDisplay, readProfileDisplay } from '../../../../features/miniapp-users/profile-display'
import { credentials } from '../../../../app/credentials'
import { scopeKey } from '../../../../features/school-context/context'
import { handlePageError, confirm } from '../../../../shared/use-page'
import { createSubmissionKeys } from '../school-changes/submission'
import { createVisiblePoll } from '../../../../features/direct-messages/poll'
import { directMessageSummary } from '../../../../features/direct-messages/summary'
import { directMessageAvailability } from '../../../../features/direct-messages/availability'
import { switchRoot } from '../../../../app/navigation'
import EmojiText from '../../../../shared/emoji/EmojiText.vue'
import MessageComposer from './MessageComposer.vue'
import MessageAvatar from './MessageAvatar.vue'
const props = defineProps<{ id: string }>()
const value = ref<Conversation>(), rows = ref<DirectMessage[]>([]), draft = ref(''), failed = ref<MessageDraft>(), error = ref(''), actionError = ref('')
const busy = ref(false), sending = ref(false), more = ref(false), scrollTarget = ref(''), scrollPosition = ref<number>(), atBottom = ref(true)
const readingHistory = ref(false), catchingUp = ref(false), loaded = ref(false), readThrough = ref(0), viewport = ref(0), keyboard = ref(0)
const latestSeq = computed(() => rows.value[rows.value.length - 1]?.seq ?? 0)
const ownAvatar = ref<string | null>(null)
const composer = ref<InstanceType<typeof MessageComposer>>()
const hasNew = computed(() => rows.value.some(item => item.seq > readThrough.value && item.sender_principal_id !== session.user?.id && item.text !== null)
  || !!value.value?.unread_count && (value.value.last_seq ?? 0) > readThrough.value)
const canMessage = computed(() => !!value.value?.can_message && sendingAllowed.value)
const sendingAllowed = ref(true)
const nicknameInitial = computed(() => Array.from(value.value?.nickname.trim() || '同')[0])
const usableHeight = computed(() => viewport.value ? Math.max(0, Math.min(viewport.value, (baseline || viewport.value) - keyboard.value)) : 0)
const instance = getCurrentInstance()?.proxy
let keyForDraft = createSubmissionKeys()
const scope = () => `${credentials.revision}:${scopeKey()}:${session.user?.id}:${props.id}`
let visible = false, generation = 0, baseline = 0, windowWidth = 0, offset = 0, gestureUntil = 0, touchActive = false, programmatic = 0
let flight: Promise<void> | undefined, viewingLatest: Promise<void> | undefined
const reads = new Set<number>()
type QueryMode = 'poll' | 'older' | 'latest'
type Rect = { id?: string; top: number; bottom: number; height: number }
const current = (turn: number, key: string) => visible && turn === generation && key === scope()
const rowId = (seq: number) => `direct-message-${seq}`
function timestamp(raw: string) {
  const date = new Date(raw)
  const format = (part: number) => String(part).padStart(2, '0')
  if (!Number.isFinite(date.getTime())) return { date: '', time: '' }
  return { date: `${date.getFullYear()}-${format(date.getMonth() + 1)}-${format(date.getDate())}`, time: `${format(date.getHours())}:${format(date.getMinutes())}` }
}
const timeline = computed(() => rows.value.map(item => ({ item, ...timestamp(item.created_at), mine: item.sender_principal_id === session.user?.id })))
function inaccessible(cause: unknown) { return !!cause && typeof cause === 'object' && 'status' in cause && [401, 403, 404].includes(Number(cause.status)) }
function clear() {
  value.value = undefined; rows.value = []; draft.value = ''; failed.value = undefined; error.value = ''; actionError.value = ''
  ownAvatar.value = null
  loaded.value = false; more.value = false; readThrough.value = 0; readingHistory.value = false; catchingUp.value = false
  atBottom.value = true; scrollTarget.value = ''; scrollPosition.value = undefined; offset = 0; gestureUntil = 0; touchActive = false; programmatic++
  reads.clear(); sendingAllowed.value = true; keyboard.value = 0; keyForDraft = createSubmissionKeys()
}
function revoke() {
  generation++; flight = undefined; viewingLatest = undefined; busy.value = false; sending.value = false
  clear()
}
function resize() {
  if (!visible) return
  const info = uni.getWindowInfo?.()
  const height = info?.windowHeight
  if (!height) return
  if (!baseline || (info.windowWidth && windowWidth !== info.windowWidth)) baseline = height
  else if (!keyboard.value) baseline = Math.max(baseline, height)
  windowWidth = info.windowWidth
  viewport.value = height
}
function setKeyboard(height: number) {
  if (!visible) return
  const pinned = atBottom.value && !readingHistory.value
  keyboard.value = height
  resize()
  if (pinned) void alignBottom()
}
function dismissComposer() { composer.value?.dismiss() }
function geometry(includeItems = false): Promise<{ viewport?: Rect; content?: Rect; items?: Rect[] }> {
  if (!uni.createSelectorQuery || !instance) return Promise.resolve({})
  return new Promise(resolve => {
    const query = uni.createSelectorQuery().in(instance)
    query.select('.dm-timeline').boundingClientRect()
    query.select('.dm-content').boundingClientRect()
    if (includeItems) query.selectAll('.dm-item').boundingClientRect()
    query.exec(result => resolve({ viewport: result?.[0], content: result?.[1], items: result?.[2] }))
  })
}
async function alignBottom(confirmPosition = false) {
  const turn = generation, key = scope(), sequence = ++programmatic
  gestureUntil = 0; touchActive = false; scrollPosition.value = undefined; scrollTarget.value = ''
  await nextTick()
  if (!current(turn, key) || sequence !== programmatic) return false
  scrollTarget.value = 'direct-message-end'
  await nextTick()
  if (!confirmPosition) return false
  for (let attempt = 0; attempt < 4 && current(turn, key) && sequence === programmatic; attempt++) {
    const layout = await geometry()
    if (current(turn, key) && sequence === programmatic && layout.content && layout.viewport && layout.content.bottom <= layout.viewport.bottom + 4) {
      atBottom.value = true; return true
    }
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 40))
  }
  return false
}
function apply(next: Conversation) {
  value.value = next; readThrough.value = Math.max(readThrough.value, next.last_read_seq ?? 0); sendingAllowed.value = true
}
async function fetchMessages(mode: QueryMode, turn: number, key: string) {
  try {
    const older = mode === 'older', snapshot = mode === 'latest' || !loaded.value
    if (older && (!more.value || !rows.value.length)) return
    const probe = mode === 'poll' && readingHistory.value
    const options = older ? { before: rows.value[0].seq } : !snapshot && !probe && latestSeq.value ? { after: latestSeq.value } : undefined
    const result = await directMessagesApi.messages(props.id, options)
    if (!current(turn, key)) return
    const before = older && result.items.length ? await geometry(true) : undefined
    if (!current(turn, key)) return
    apply(result.conversation); error.value = ''; loaded.value = true
    if (probe) return
    const merged = [...new Map([...(snapshot ? [] : rows.value), ...result.items].map(item => [item.id, item])).values()].sort((first, second) => first.seq - second.seq)
    if (older || !options) more.value = result.has_more
    if (!older && merged.length > 90) more.value = true
    if (!older) catchingUp.value = !!options && result.has_more
    if (snapshot) readingHistory.value = false
    if (older && result.items.length) readingHistory.value = true
    if (!older && !snapshot && result.items.length && !atBottom.value && merged.length > 90) {
      readingHistory.value = true; return
    }
    const anchor = before?.items?.find(item => item.bottom > (before.viewport?.top ?? Infinity))
    const anchorIndex = anchor ? merged.findIndex(item => rowId(item.seq) === anchor.id) : -1
    const start = Math.max(0, anchorIndex - 89)
    if (older && start) more.value = true
    rows.value = older ? merged.slice(start, start + 90) : merged.slice(-90)
    if (older && before?.viewport && result.items.length) {
      const previous = offset
      scrollTarget.value = ''; scrollPosition.value = undefined; gestureUntil = 0; touchActive = false
      await nextTick()
      const after = await geometry(true)
      if (!current(turn, key)) return
      const target = after.items?.find(item => item.id === anchor?.id)
      if (target && anchor && after.viewport) {
        scrollPosition.value = Math.max(0, offset + target.top - after.viewport.top - (anchor.top - before.viewport.top))
      } else if (anchor?.id) scrollTarget.value = anchor.id
      else scrollPosition.value = previous
    } else if (mode !== 'latest' && (snapshot || atBottom.value && result.items.length && !touchActive)) {
      await alignBottom()
    }
  } catch (cause) {
    if (current(turn, key)) { if (directMessageAvailability.reject(cause)) return; if (inaccessible(cause)) revoke(); error.value = handlePageError(cause); throw cause }
  }
}
async function load(mode: QueryMode = 'poll') {
  if (!visible || !directMessageAvailability.enabled.value || mode === 'poll' && (flight || viewingLatest)) return
  const turn = generation, key = scope()
  while (flight) { await flight.catch(() => {}); if (!current(turn, key)) return }
  if (!current(turn, key)) return
  busy.value = true
  const operation = fetchMessages(mode, turn, key)
  flight = operation
  try { await operation } finally { if (flight === operation) { flight = undefined; busy.value = false } }
}
const poll = createVisiblePoll(() => load(), 5_000)
async function readLatest(seq: number) {
  const turn = generation, key = scope()
  if (!visible || !value.value || !seq || seq <= readThrough.value || reads.has(seq)) return
  reads.add(seq)
  try {
    await directMessagesApi.read(props.id, seq)
    if (current(turn, key) && reads.has(seq)) { readThrough.value = Math.max(readThrough.value, seq); actionError.value = ''; void directMessageSummary.invalidate() }
  } catch (cause) { if (current(turn, key) && reads.has(seq) && !directMessageAvailability.reject(cause)) { if (inaccessible(cause)) revoke(); actionError.value = handlePageError(cause) } }
  finally { if (current(turn, key)) reads.delete(seq) }
}
function latest(mark = true) {
  if (!visible) return Promise.resolve()
  if (viewingLatest) return viewingLatest
  const turn = generation, key = scope()
  const operation = (async () => {
    try { await load('latest') } catch { return }
    if (!current(turn, key)) return
    const seq = latestSeq.value
    if (await alignBottom(mark) && current(turn, key) && seq === latestSeq.value && seq >= (value.value?.last_seq ?? 0)) await readLatest(seq)
  })().finally(() => { if (viewingLatest === operation) viewingLatest = undefined })
  viewingLatest = operation
  return operation
}
function userMove() { touchActive = true; gestureUntil = Date.now() + 1000; programmatic++ }
function userEnd() { touchActive = false }
function scrolled(event: { detail: { scrollTop: number; scrollHeight: number } }) {
  offset = event.detail.scrollTop
  const turn = generation, key = scope(), sampledOffset = offset
  void geometry().then(({ viewport: bounds }) => {
    if (bounds && current(turn, key) && sampledOffset === offset) atBottom.value = event.detail.scrollHeight - sampledOffset - bounds.height <= 4
  })
}
function reachedBottom() {
  atBottom.value = true
  if (Date.now() <= gestureUntil && !readingHistory.value && !catchingUp.value && !flight && !viewingLatest && (value.value?.last_seq ?? 0) <= latestSeq.value) {
    gestureUntil = 0; void readLatest(latestSeq.value)
  }
}
async function send(retry = false, input = draft.value) {
  if (!visible || !directMessageAvailability.enabled.value || sending.value || !value.value || (retry ? !failed.value : !canMessage.value || !!failed.value)) return
  const turn = generation, key = scope()
  let outgoing: MessageDraft
  try {
    const text = retry && failed.value ? failed.value.text : normalizeMessageText(input)
    outgoing = retry && failed.value ? failed.value : { text, client_message_id: keyForDraft({ conversation: props.id, text }) }
  } catch (cause) { actionError.value = handlePageError(cause); return }
  sending.value = true; actionError.value = ''
  try {
    const result = await directMessagesApi.send(props.id, outgoing)
    if (!visible || turn !== generation || key !== scope()) return
    if (!readingHistory.value && result.seq === latestSeq.value + 1) {
      if (rows.value.length === 90) more.value = true
      rows.value = [...rows.value, result].slice(-90)
    }
    failed.value = undefined
    if (draft.value.replace(/\r\n/g, '\n').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '') === outgoing.text) draft.value = ''
    keyForDraft = createSubmissionKeys()
    await latest(false)
  } catch (cause) {
    if (visible && turn === generation && key === scope()) {
      if (directMessageAvailability.reject(cause)) return
      if (inaccessible(cause) && Number((cause as { status: number }).status) !== 403) revoke()
      else { failed.value = outgoing; if (Number((cause as { status?: number } | undefined)?.status) === 403) sendingAllowed.value = false }
      actionError.value = handlePageError(cause)
      void poll.refresh()
    }
  } finally { if (turn === generation) sending.value = false }
}
async function mute() {
  if (!value.value || !visible) return
  const turn = generation, key = scope(), muted = !value.value.muted
  try { await directMessagesApi.preferences(props.id, muted); if (visible && turn === generation && key === scope() && value.value) { value.value.muted = muted; void directMessageSummary.invalidate() } }
  catch (cause) { if (current(turn, key) && !directMessageAvailability.reject(cause)) { if (inaccessible(cause)) revoke(); actionError.value = handlePageError(cause) } }
}
async function block() {
  const active = value.value
  if (!active || active.kind !== 'peer' || !active.school_id || !visible) return
  const turn = generation, key = scope()
  if (!await confirm(active.blocked_by_me ? '解除本人设置的私信屏蔽？不会自动回关。' : '屏蔽私信后双方都不能继续发送，关注关系不变。')) return
  if (!visible || turn !== generation || key !== scope()) return
  try {
    const relation = await directMessagesApi.block(active.school_id, active.target_account_id, !active.blocked_by_me)
    if (current(turn, key) && value.value) {
      value.value = { ...value.value, blocked_by_me: relation.blocked_by_me, is_mutual: relation.is_mutual, can_message: relation.can_message, message_disabled_reason: relation.message_disabled_reason }
      actionError.value = ''
      await poll.refresh()
    }
  } catch (cause) { if (current(turn, key) && !directMessageAvailability.reject(cause)) actionError.value = handlePageError(cause) }
}
async function report(item: DirectMessage) {
  if (!visible || !item.text) return
  const turn = generation, key = scope()
  const reason = await new Promise<string | undefined>(resolve => uni.showModal({ title: '举报这条私信', content: '仅提交所选消息及前后最多各两条作为审核证据。', editable: true, placeholderText: '填写举报原因（最多500字）', success: result => resolve(result.confirm ? result.content : undefined), fail: () => resolve(undefined) }))
  if (!visible || turn !== generation || key !== scope() || !reason?.trim()) return
  try { await directMessagesApi.report(item.id, reason.trim()); if (visible && turn === generation && key === scope()) uni.showToast({ title: '举报已受理', icon: 'none' }) }
  catch (cause) { if (current(turn, key) && !directMessageAvailability.reject(cause)) actionError.value = handlePageError(cause) }
}
function settings() {
  const active = value.value
  if (!active || !visible) return
  const turn = generation, key = scope()
  uni.showActionSheet({ itemList: [active.muted ? '关闭免打扰' : '开启免打扰', ...(active.kind === 'peer' ? [active.blocked_by_me ? '解除私信屏蔽' : '屏蔽私信'] : [])], success: ({ tapIndex }) => {
    if (!current(turn, key)) return
    if (tapIndex === 0) void mute()
    else if (tapIndex === 1) void block()
  } })
}
function hide() {
  visible = false; generation++; poll.stop(); uni.offWindowResize?.(resize)
  flight = undefined; viewingLatest = undefined; clear(); busy.value = false; sending.value = false; baseline = 0; windowWidth = 0; viewport.value = 0
}
function startConversation() {
  const turn = generation, key = scope()
  ownAvatar.value = cachedProfileDisplay()?.avatar_url ?? null
  void readProfileDisplay().then(profile => { if (current(turn, key)) ownAvatar.value = profile?.avatar_url ?? null }, () => {
    if (current(turn, key)) ownAvatar.value = cachedProfileDisplay()?.avatar_url ?? null
  })
  return poll.start()
}
function show() {
  hide(); visible = true; resize(); uni.onWindowResize?.(resize)
  void directMessageAvailability.refresh()
  if (directMessageAvailability.enabled.value) return startConversation()
}
const availability = directMessageAvailability.status
watch(directMessageAvailability.enabled, enabled => {
  if (!visible) return
  if (enabled) void startConversation()
  else { poll.stop(); revoke() }
}, { flush: 'sync' })
watch(scope, hide, { flush: 'sync' })
onUnmounted(hide)
defineExpose({ show, hide, refresh: () => poll.refresh() })
</script>
<template>
  <view v-if="availability !== 'enabled'" class="page">
    <text role="status">{{ availability === 'disabled' ? '私信功能已关闭' : '正在确认私信可用状态' }}</text>
    <button size="mini" @tap="switchRoot('messages')">返回消息通知</button>
  </view>
  <view v-else class="direct-conversation" :style="{ height: usableHeight ? `${usableHeight}px` : '100vh', paddingBottom: keyboard ? '0px' : 'env(safe-area-inset-bottom)' }">
    <view v-if="value" class="conversation-heading">
      <MessageAvatar :source="value.avatar_url" :fallback="nicknameInitial" />
      <view class="identity"><view class="nickname"><text class="nickname-name">{{ value.nickname }}</text><text v-if="value.official" class="badge">官方</text></view><text class="meta">{{ value.official ? '平台官方联系' : value.is_mutual ? '本校同学 · 已互关' : '本校同学 · 未互关' }}</text></view>
      <button class="settings lj-button--plain" aria-label="会话设置" @tap="settings">···</button>
    </view>
    <text v-if="value" class="official-notice">获授权的管理员可因监管查阅私信。</text>
    <text v-if="value?.official" class="official-notice">平台官方联系，可直接回复。不会索要密码、验证码或要求私下转账。</text>
    <view class="dm-chat">
      <scroll-view scroll-y class="dm-timeline" :scroll-into-view="scrollTarget" :scroll-top="scrollPosition" :lower-threshold="4" @tap.self="dismissComposer" @scroll="scrolled" @scrolltolower="reachedBottom" @touchmove="userMove" @touchend="userEnd" @touchcancel="userEnd">
        <view class="dm-content" @tap.self="dismissComposer">
          <button v-if="more" size="mini" class="older lj-button--plain" :disabled="busy" @tap="load('older').catch(() => {})">加载更早消息</button>
          <view v-if="!loaded && !error && !actionError" class="empty">正在加载…</view>
          <view v-else-if="loaded && !timeline.length" class="empty"><text>还没有私信</text><text v-if="canMessage">发条消息，开启对话吧。</text></view>
          <view v-for="(message, index) in timeline" :id="rowId(message.item.seq)" :key="message.item.id" class="dm-item">
            <view v-if="message.date && message.date !== timeline[index - 1]?.date" class="date-label">{{ message.date }}</view>
            <view class="message" :class="{ mine: message.mine }" :aria-label="message.mine ? '我发送的消息' : `${value?.nickname ?? '对方'}发送的消息`">
              <MessageAvatar v-if="!message.mine" :source="value?.avatar_url" :fallback="nicknameInitial" />
              <view class="message-content">
                <view class="bubble"><EmojiText v-if="message.item.text !== null" :text="message.item.text" /><text v-else>该消息正文已按保留规则清理</text></view>
                <view class="message-meta"><text v-if="message.time">{{ message.time }}</text><button v-if="message.item.text && !message.mine" class="report lj-button--plain" :aria-label="`举报第${message.item.seq}条消息`" @tap="report(message.item)">举报</button></view>
              </view>
              <MessageAvatar v-if="message.mine" :source="ownAvatar" fallback="我" />
            </view>
          </view>
          <view id="direct-message-end" class="timeline-end" @tap="dismissComposer" />
        </view>
      </scroll-view>
      <button v-if="rows.length && (hasNew || !atBottom || readingHistory || catchingUp)" class="latest" @tap="latest()">{{ hasNew ? '有新消息 · 查看最新并标为已读' : '回到最新' }}</button>
    </view>
    <view v-if="error || actionError" class="feedback" role="status"><text class="feedback-message">{{ error || actionError }}</text><button v-if="error || !value" class="feedback-action" size="mini" :disabled="busy" @tap="poll.refresh">刷新</button></view>
    <view v-if="failed" class="feedback pending"><view class="pending-text">未确认发送：<EmojiText :text="failed.text" /></view><button class="feedback-action" size="mini" :disabled="sending" @tap="send(true)">重试</button></view>
    <view v-if="value && !canMessage" class="feedback"><text class="feedback-message">{{ value.blocked_by_me ? '已屏蔽私信，双方暂不能发送' : value.message_disabled_reason === 'mutual_follow_required' ? '已不再互相关注，暂不能发送私信' : '当前无法发送私信' }}</text><button v-if="value.blocked_by_me" class="feedback-action" size="mini" @tap="block">解除屏蔽</button></view>
    <MessageComposer v-if="value" ref="composer" v-model="draft" :disabled="!canMessage" :sending="sending" :height="usableHeight || 540" :pending="!!failed" @submit="send(false, $event)" @keyboard="setKeyboard" />
  </view>
</template>
<style scoped>
.direct-conversation { box-sizing: border-box; display: flex; flex-direction: column; overflow: hidden; background: #f3f7f4; color: #192b25; }
.conversation-heading { display: flex; align-items: center; flex: none; gap: 10px; padding: 9px 14px; border-bottom: 1px solid #dce7e0; background: #fff; }
.identity { flex: 1; min-width: 0; }
.nickname { display: flex; align-items: center; gap: 6px; font-size: 17px; font-weight: 700; }
.nickname-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta, .date-label, .message-meta { color: #52665e; font-size: 12px; }
.badge { flex: none; padding: 2px 6px; border-radius: 5px; color: #215c47; background: #e4eee8; font-size: 11px; }
.settings { width: 44px; height: 44px; min-height: 44px; margin: 0; padding: 0; border-radius: 12px; color: #215c47; background: #eff5f1; font-size: 24px; }
.official-notice { flex: none; margin: 8px 14px 0; padding: 7px 10px; border-radius: 10px; color: #624816; background: #f5ecd7; font-size: 12px; }
.dm-chat { position: relative; flex: 1; min-height: 0; }
.dm-timeline { height: 100%; width: 100%; }
.dm-content { box-sizing: border-box; min-height: 100%; padding: 12px 14px 0; }
.date-label { text-align: center; padding: 3px 0 13px; }
.message { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 12px; }
.message.mine { justify-content: flex-end; }
.message-content { min-width: 0; max-width: 76%; }
.bubble { padding: 8px 11px; border: 1px solid #e1eae4; border-radius: 4px 14px 14px 14px; background: #fff; font-size: 15px; line-height: 1.55; white-space: pre-wrap; overflow-wrap: anywhere; }
.mine .bubble { border-color: #c6e3d1; border-radius: 14px 4px 14px 14px; background: #d9eee1; }
.message-meta { display: flex; align-items: center; gap: 6px; }
.mine .message-meta { justify-content: flex-end; padding-top: 4px; }
.report { color: #52665e; min-height: 32px; margin: 0; padding: 0 8px; font-size: 11px; }
.timeline-end { height: 44px; }
.latest { position: absolute; bottom: 5px; left: 50%; transform: translateX(-50%); width: max-content; max-width: 95%; min-height: 36px; padding: 0 12px; color: #fff; background: var(--primary, #215c47); border-radius: 20px; font-size: 12px; }
.empty { display: grid; gap: 4px; padding: 24px 12px; text-align: center; color: #52665e; font-size: 13px; }
.older { display: block; margin: 0 auto 7px; color: #215c47; }
.feedback { flex: none; display: flex; align-items: center; gap: 8px; padding: 4px 14px; background: #fff; color: #52665e; font-size: 12px; }
.feedback-message { min-width: 0; overflow-wrap: anywhere; }
.feedback-action { flex: none; margin: 0 0 0 auto; }
.pending { color: #8d3c2e; }
.pending-text { min-width: 0; max-height: 40px; overflow: hidden; overflow-wrap: anywhere; }
</style>
