<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { operationsApi, type Display, type HomePopupCandidate, type HomePopupEvent } from './api'
import { automaticHomePopups, isPopupCurrent, popupAutomaticKey, popupHistoryKey, readPopupHistory, sortHomePopups } from './home-popup-policy'
import { popupKey, uuid } from './policy'
import { schoolContext, scopeKey } from '../school-context/context'
import { session } from '../identity/session'
import { imagePath, invalidateImage, releaseImages } from '../media/files'
import { executeBannerAction } from './banner-actions'
import type { HomeOverlay } from './use-home-overlay'
import ImagePreview from './ImagePreview.vue'

const props = defineProps<{ snapshot: Display; active: boolean; ready: boolean; autoEnabled: boolean; entry: number; offset: number; overlay: HomeOverlay }>()
const emit = defineEmits<{ refresh: [] }>()
const overlayId = 'home-operation-popups'
const owner = {}
const selected = shallowRef<HomePopupCandidate>()
const source = ref(''), rendered = ref(false)
const clock = ref(0)
const now = () => Date.now() + props.offset
const visible = computed(() => props.overlay.state.value.kind === 'groupQr' && props.overlay.state.value.id === overlayId)
const preview = computed(() => props.overlay.state.value.kind === 'groupQrPreview' && props.overlay.state.value.id === overlayId)
const rows = computed(() => {
  void clock.value
  return sortHomePopups((props.snapshot.home_popups ?? []).filter(popup => isPopupCurrent(popup, now())))
})
let generation = 0, opportunityUsed = false, choosing = false, attempt = ''
const loadTurn = ref(0)
let expiry: ReturnType<typeof setTimeout> | undefined
const skipped = new Set<string>()
const retryTimers = new Set<ReturnType<typeof setTimeout>>()
let entryCandidates: Set<string> | undefined
const version = (popup: HomePopupCandidate) => `${popup.id}:${popup.publication}`

function send(popup: HomePopupCandidate, event_type: HomePopupEvent['event_type'], attempt_id = attempt) {
  const school = schoolContext.id, scope = scopeKey(), user = session.user?.id
  if (!school || !user) return
  const event = { event_id: uuid(), resource_id: popup.id, publication: popup.publication, event_type, attempt_id, entry: 'auto' as const }
  void operationsApi.homePopupEvent(school, event).catch(() => {
    if (scope !== scopeKey() || user !== session.user?.id) return
    const timer = setTimeout(() => {
      retryTimers.delete(timer)
      if (scope === scopeKey() && user === session.user?.id) void operationsApi.homePopupEvent(school, event).catch(() => {})
    }, 1200)
    retryTimers.add(timer)
  })
}

function current(popup: HomePopupCandidate) {
  return props.active && !!session.user && (props.snapshot.home_popups ?? []).some(row => row.id === popup.id && row.publication === popup.publication && isPopupCurrent(row, now()))
}

function shown(turn: number) {
  const popup = selected.value, user = session.user?.id, school = schoolContext.id
  if (!popup || !user || turn !== loadTurn.value || !props.ready || !visible.value || !current(popup)) return
  const stamp = now()
  uni.setStorageSync(popupHistoryKey(user, school, popup), stamp)
  if (popup.style === 'qrcode' && popup.reminder === 1) uni.setStorageSync(popupKey(user, school, popup.id), stamp)
  uni.setStorageSync(popupAutomaticKey(user, school), stamp)
  send(popup, 'view')
}

function resetDetail() {
  loadTurn.value++
  selected.value = undefined; source.value = ''; rendered.value = false
  releaseImages(owner)
}

function close() {
  if (selected.value && (visible.value || preview.value)) send(selected.value, 'close')
  resetDetail()
  props.overlay.cancelQr(overlayId)
}

function failImage(turn: number) {
  const popup = selected.value
  if (turn !== loadTurn.value || !popup || !current(popup)) return
  if (popup.image_url) invalidateImage(schoolContext.id, popup.image_url)
  skipped.add(version(popup))
  send(popup, 'asset_failure')
  resetDetail()
  props.overlay.cancelQr(overlayId)
  void automatic()
}

function imageTurn(event: unknown) {
  return Number((event as { currentTarget?: { dataset?: { turn?: number | string } } } | null)?.currentTarget?.dataset?.turn)
}

function imageLoaded(turn: number) {
  if (turn !== loadTurn.value || !selected.value || rendered.value) return
  rendered.value = true
  openPrepared()
}

function canPrepare() { return props.active && props.autoEnabled && !opportunityUsed }
function canOpen() { return props.ready && canPrepare() }

function openPrepared() {
  const popup = selected.value, turn = loadTurn.value
  if (!popup || !rendered.value || !canOpen() || props.overlay.state.value.kind !== 'none') return
  const valid = () => turn === loadTurn.value && canOpen() && current(popup) && eligible().some(row => version(row) === version(popup))
  if (!valid()) { resetDetail(); void automatic(); return }
  props.overlay.requestQr({ id: overlayId, valid, opened: () => {
    opportunityUsed = true
    void nextTick(() => shown(turn))
  } })
}

function eligible() {
  const user = session.user?.id, school = schoolContext.id
  if (!user || !school) return []
  const candidates = automaticHomePopups(rows.value, now(), Number(uni.getStorageSync(popupAutomaticKey(user, school))),
    popup => readPopupHistory(user, school, popup, key => uni.getStorageSync(key)))
  entryCandidates ??= new Set(candidates.map(version))
  return candidates.filter(popup => entryCandidates?.has(version(popup)))
}

async function automatic() {
  if (!canPrepare() || choosing) return
  if (selected.value) { openPrepared(); return }
  const turn = generation, school = schoolContext.id
  choosing = true
  try {
    while (turn === generation && canPrepare()) {
      const popup = eligible().find(row => !skipped.has(version(row)))
      if (!popup) return
      const token = uuid()
      let path = ''
      try {
        if (popup.image_url) path = await imagePath(school, popup.image_url, owner, undefined, 'background')
        if (!path && popup.style !== 'text') throw new Error('弹窗图片不可用')
      } catch {
        if (turn !== generation || !canPrepare()) return
        skipped.add(version(popup))
        if (current(popup)) send(popup, 'asset_failure', token)
        continue
      }
      if (turn !== generation || !canPrepare()) return
      if (!current(popup) || !eligible().some(row => row.id === popup.id && row.publication === popup.publication)) continue
      loadTurn.value++
      attempt = token; source.value = path; rendered.value = !path; selected.value = popup
      openPrepared()
      return
    }
  } finally { if (turn === generation) choosing = false }
}

async function action() {
  const popup = selected.value
  if (!popup || !props.ready || !visible.value || !current(popup) || !popup.action_available) return
  send(popup, 'action_click')
  try { await executeBannerAction(popup.action, schoolContext.id); if (selected.value === popup) close() }
  catch { if (selected.value === popup) uni.showToast({ title: '详情暂不可用', icon: 'none' }) }
}

function reset() {
  generation++; choosing = false; opportunityUsed = false; skipped.clear()
  entryCandidates = undefined
  for (const timer of retryTimers) globalThis.clearTimeout(timer)
  retryTimers.clear(); globalThis.clearTimeout(expiry)
  resetDetail(); props.overlay.cancelQr(overlayId)
}

watch(() => props.entry, reset, { flush: 'sync' })
watch(() => props.active, active => { if (!active) reset() }, { immediate: true })
watch(() => props.ready, ready => {
  if (ready) { void automatic(); return }
  if (opportunityUsed) { resetDetail(); props.overlay.cancelQr(overlayId) }
})
watch([() => props.snapshot, () => props.active, () => props.offset, clock], () => {
  globalThis.clearTimeout(expiry)
  if (!props.active) return
  if (selected.value && !current(selected.value)) close()
  const stamp = now()
  const end = Math.min(...(props.snapshot.home_popups ?? []).map(row => row.ends_at ? Date.parse(row.ends_at) : Infinity).filter(time => time > stamp))
  if (Number.isFinite(end)) expiry = setTimeout(() => { clock.value++; emit('refresh') }, Math.min(end - stamp + 1, 2147483647))
  void automatic()
}, { immediate: true })
watch(() => props.overlay.state.value.kind, kind => { if (kind === 'none') void automatic() })
onUnmounted(reset)
</script>

<template>
  <view>
    <view v-if="selected && !preview" class="popup-mask" :class="{ 'popup-preparing': !visible }" @touchmove.stop.prevent @tap="visible && close()">
      <view class="popup-dialog" :role="visible ? 'dialog' : undefined" :aria-modal="visible ? 'true' : undefined" :aria-hidden="!visible" :aria-label="visible ? selected.title : undefined" @tap.stop>
        <view v-if="visible" class="popup-heading"><text>{{ selected.title }}</text><button class="lj-button--plain popup-close" @tap="close">关闭</button></view>
        <scroll-view scroll-y class="popup-content">
          <text v-if="visible" class="popup-body">{{ selected.content }}</text>
          <image v-if="source" class="popup-image" :key="loadTurn" :src="source" :data-turn="loadTurn" :aria-label="selected.alt || selected.title" :show-menu-by-longpress="selected.style === 'qrcode'" mode="aspectFit" @load="imageLoaded(imageTurn($event))" @error="failImage(imageTurn($event))" @tap="visible && overlay.previewQr(overlayId)" />
          <button v-if="visible && selected.action.kind !== 'none'" class="popup-action" :disabled="!selected.action_available" @tap="action">{{ selected.action_available ? selected.action_label || '查看详情' : '详情暂不可用' }}</button>
        </scroll-view>
      </view>
    </view>
    <ImagePreview v-if="preview && selected && source" :source="source" :title="selected.title" :image-menu="selected.style === 'qrcode'" close-label="返回弹窗" @close="overlay.returnQr(overlayId)" />
  </view>
</template>

<style scoped>
.popup-mask { position: fixed; inset: 0; z-index: 2000; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, .5); }
.popup-preparing { visibility: hidden; pointer-events: none; }
.popup-dialog { display: flex; flex-direction: column; width: 86%; max-height: 82vh; padding: 24rpx; border-radius: 20rpx; background: white; box-sizing: border-box; }
.popup-heading { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; font-weight: 600; overflow-wrap: anywhere; }
.popup-heading .popup-close { flex: none; margin: 0; }
.popup-content { max-height: 65vh; }
.popup-body { white-space: pre-wrap; overflow-wrap: anywhere; }
.popup-image { display: block; width: 100%; height: 440rpx; }
.popup-action { margin: 8rpx 0; }
</style>
