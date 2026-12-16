<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { operationsApi, type Display, type HomePopupCandidate, type HomePopupEntry, type HomePopupEvent } from './api'
import { automaticHomePopups, isPopupCurrent, popupAutomaticKey, popupHistoryKey, readPopupHistory, sortHomePopups } from './home-popup-policy'
import { popupKey, uuid } from './policy'
import { schoolContext, scopeKey } from '../school-context/context'
import { session } from '../identity/session'
import { imagePath, invalidateImage, releaseImages } from '../media/files'
import { executeBannerAction } from './banner-actions'
import type { HomeOverlay } from './use-home-overlay'
import HomeContactActions from './HomeContactActions.vue'
import ImagePreview from './ImagePreview.vue'

const props = defineProps<{ snapshot: Display; active: boolean; autoEnabled: boolean; entry: number; offset: number; overlay: HomeOverlay }>()
const emit = defineEmits<{ refresh: [] }>()
const overlayId = 'home-operation-popups'
const owner = {}
const contacts = shallowRef<InstanceType<typeof HomeContactActions>>()
const selected = shallowRef<HomePopupCandidate>()
const list = ref<'announcement' | 'school_group'>()
const source = ref(''), error = ref(''), loading = ref(false), rendered = ref(false)
const clock = ref(0)
const now = () => Date.now() + props.offset
const visible = computed(() => props.overlay.state.value.kind === 'groupQr' && props.overlay.state.value.id === overlayId)
const preview = computed(() => props.overlay.state.value.kind === 'groupQrPreview' && props.overlay.state.value.id === overlayId)
const rows = computed(() => {
  void clock.value
  return sortHomePopups((props.snapshot.home_popups ?? []).filter(popup => isPopupCurrent(popup, now())))
})
const groups = computed(() => rows.value.filter(popup => popup.style === 'qrcode'))
const listed = computed(() => list.value === 'school_group' ? groups.value : rows.value)
let generation = 0, opportunityUsed = false, choosing = false, attempt = ''
const loadTurn = ref(0)
let placement: HomePopupEntry = 'auto'
let expiry: ReturnType<typeof setTimeout> | undefined
const skipped = new Set<string>()
const retryTimers = new Set<ReturnType<typeof setTimeout>>()
let entryCandidates: Set<string> | undefined
const version = (popup: HomePopupCandidate) => `${popup.id}:${popup.publication}`

function send(popup: HomePopupCandidate, event_type: HomePopupEvent['event_type'], attempt_id = attempt, entry = placement) {
  const school = schoolContext.id, scope = scopeKey(), user = session.user?.id
  if (!school || !user) return
  const event = { event_id: uuid(), resource_id: popup.id, publication: popup.publication, event_type, attempt_id, entry }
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
  if (!popup || !user || turn !== loadTurn.value || rendered.value || !visible.value || !current(popup)) return
  rendered.value = true
  const stamp = now()
  uni.setStorageSync(popupHistoryKey(user, school, popup), stamp)
  if (popup.style === 'qrcode' && popup.reminder === 1) uni.setStorageSync(popupKey(user, school, popup.id), stamp)
  if (placement === 'auto') uni.setStorageSync(popupAutomaticKey(user, school), stamp)
  send(popup, 'view')
}

function resetDetail() {
  loadTurn.value++
  selected.value = undefined; source.value = ''; error.value = ''; loading.value = false; rendered.value = false
  releaseImages(owner)
}

function close() {
  if (selected.value) send(selected.value, 'close')
  resetDetail(); list.value = undefined
  props.overlay.cancelQr(overlayId)
}

async function load() {
  const popup = selected.value
  if (!popup?.image_url || loading.value) return
  const turn = ++loadTurn.value, school = schoolContext.id
  loading.value = true; error.value = ''; source.value = ''
  try {
    const path = await imagePath(school, popup.image_url, owner, undefined, 'interaction')
    if (turn === loadTurn.value && current(popup)) source.value = path
  } catch {
    if (turn === loadTurn.value && current(popup)) failImage(turn)
  } finally {
    if (turn === loadTurn.value) loading.value = false
  }
}

function failImage(turn: number) {
  const popup = selected.value
  if (turn !== loadTurn.value || !popup || !current(popup)) return
  if (popup.image_url) invalidateImage(schoolContext.id, popup.image_url)
  source.value = ''; error.value = '图片加载失败'
  send(popup, 'asset_failure')
}

function imageTurn(event: unknown) {
  return Number((event as { currentTarget?: { dataset?: { turn?: number | string } } } | null)?.currentTarget?.dataset?.turn)
}

function start(popup: HomePopupCandidate, entry: HomePopupEntry, token = uuid(), path = '') {
  loadTurn.value++
  selected.value = popup; placement = entry; attempt = token
  source.value = path; error.value = ''; rendered.value = false; loading.value = false
  if (popup.style === 'text') { const turn = loadTurn.value; void nextTick(() => shown(turn)) }
  else if (!path) void load()
}

function showList(kind: 'announcement' | 'school_group') {
  if (!props.active || props.overlay.state.value.kind !== 'none' || !(kind === 'school_group' ? groups.value : rows.value).length) return
  props.overlay.requestQr({ id: overlayId, valid: () => props.active, opened: () => {
    list.value = kind
    if (kind === 'school_group' && groups.value.length === 1) start(groups.value[0], kind)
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
  if (!props.active || !props.autoEnabled || opportunityUsed || choosing) return
  if (!eligible().length || props.overlay.state.value.kind !== 'none') return
  const turn = generation, school = schoolContext.id
  choosing = true
  try {
    while (turn === generation && props.active && props.overlay.state.value.kind === 'none') {
      const popup = eligible().find(row => !skipped.has(version(row)))
      if (!popup) return
      const token = uuid()
      let path = ''
      try {
        if (popup.image_url) path = await imagePath(school, popup.image_url, owner, undefined, 'visible')
      } catch {
        if (turn !== generation) return
        skipped.add(version(popup))
        if (current(popup)) send(popup, 'asset_failure', token, 'auto')
        continue
      }
      if (turn !== generation || props.overlay.state.value.kind !== 'none') return
      if (!current(popup) || !eligible().some(row => row.id === popup.id && row.publication === popup.publication)) continue
      props.overlay.requestQr({ id: overlayId, valid: () => turn === generation && current(popup), opened: () => {
        opportunityUsed = true
        start(popup, 'auto', token, path)
      } })
      return
    }
  } finally { if (turn === generation) choosing = false }
}

async function action() {
  const popup = selected.value
  if (!popup || !current(popup) || !popup.action_available) return
  send(popup, 'action_click')
  try { await executeBannerAction(popup.action, schoolContext.id); if (selected.value === popup) close() }
  catch { if (selected.value === popup) uni.showToast({ title: '详情暂不可用', icon: 'none' }) }
}

function reset() {
  generation++; choosing = false; opportunityUsed = false; skipped.clear()
  entryCandidates = undefined
  for (const timer of retryTimers) clearTimeout(timer)
  retryTimers.clear(); clearTimeout(expiry)
  resetDetail(); list.value = undefined; props.overlay.cancelQr(overlayId)
}

watch(() => props.entry, reset, { flush: 'sync' })
watch([() => props.active, () => props.snapshot], ([active]) => {
  if (active) void nextTick(() => { if (props.active) void contacts.value?.show({ state: 'ready', school: schoolContext.id }, props.snapshot) })
  else { reset(); contacts.value?.hide() }
}, { immediate: true })
watch([() => props.snapshot, () => props.active, () => props.offset, clock], () => {
  clearTimeout(expiry)
  if (!props.active) return
  if (selected.value && !current(selected.value) || list.value && !listed.value.length) close()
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
    <HomeContactActions ref="contacts" :group-available="groups.length > 0" :overlay="overlay" @group="showList('school_group')" />
    <button v-if="rows.length" class="popup-announcement lj-button--plain" @tap="showList('announcement')">校园公告</button>
    <view v-if="visible" class="popup-mask" @touchmove.stop.prevent @tap="close">
      <view class="popup-dialog" role="dialog" aria-modal="true" :aria-label="selected?.title || (list === 'school_group' ? '校内互助群' : '校园公告')" @tap.stop>
        <view class="popup-heading"><text>{{ selected?.title || (list === 'school_group' ? '校内互助群' : '校园公告') }}</text><button class="lj-button--plain" @tap="close">关闭</button></view>
        <scroll-view scroll-y class="popup-content">
          <template v-if="selected">
            <text class="popup-body">{{ selected.content }}</text>
            <text v-if="loading">图片加载中…</text>
            <button v-if="error" @tap="load">{{ error }}，点击重试</button>
            <image v-if="source" :key="loadTurn" :src="source" :data-turn="loadTurn" :aria-label="selected.alt || selected.title" :show-menu-by-longpress="selected.style === 'qrcode'" mode="aspectFit" @load="shown(imageTurn($event))" @error="failImage(imageTurn($event))" @tap="rendered && overlay.previewQr(overlayId)" />
            <button v-if="selected.action.kind !== 'none'" :disabled="!selected.action_available" @tap="action">{{ selected.action_available ? selected.action_label || '查看详情' : '详情暂不可用' }}</button>
            <button v-if="list && listed.length > 1" @tap="send(selected, 'close'); resetDetail()">返回列表</button>
          </template>
          <button v-for="popup in selected ? [] : listed" :key="popup.id" class="popup-row lj-button--plain" @tap="start(popup, list || 'announcement')">{{ popup.title }}</button>
        </scroll-view>
      </view>
    </view>
    <ImagePreview v-if="preview && selected && source" :source="source" :title="selected.title" :image-menu="selected.style === 'qrcode'" close-label="返回弹窗" @close="overlay.returnQr(overlayId)" />
  </view>
</template>

<style scoped>
.popup-mask { position: fixed; inset: 0; z-index: 2000; display: flex; align-items: center; justify-content: center; background: rgba(0, 0, 0, .5); }
.popup-dialog { display: flex; flex-direction: column; width: 86%; max-height: 82vh; padding: 24rpx; border-radius: 20rpx; background: white; box-sizing: border-box; }
.popup-heading { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; font-weight: 600; overflow-wrap: anywhere; }
.popup-heading button { flex: none; margin: 0; }
.popup-content { max-height: 65vh; }
.popup-body { white-space: pre-wrap; overflow-wrap: anywhere; }
.popup-content image { display: block; width: 100%; height: 440rpx; }
.popup-content button, .popup-announcement { margin: 8rpx 0; }
.popup-row { display: block; width: 100%; text-align: left; }
</style>
