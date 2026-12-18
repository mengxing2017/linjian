<script setup lang="ts">
import { ref, computed, onUnmounted, watch } from 'vue'
import { operationsApi, MAX_HOME_BANNERS, HOME_BANNER_RATIO, HOME_BANNER_INTERVAL, HOME_BANNER_DURATION, type OperationResource } from './api'
import { uuid } from './policy'
import { bannerImageKey, bannerImagePath, releaseImages, removeBannerImage } from '../media/files'
import { executeBannerAction } from './banner-actions'
import { isCurrentBanner } from './home-banner-cache'
import { schoolContext, scopeKey } from '../school-context/context'
import { session } from '../identity/session'
import { validPostTarget } from '../identity/return-target'
import type { HomeOverlay } from './use-home-overlay'
import BannerPreview from './BannerPreview.vue'
const props = defineProps<{ banners: OperationResource[]; active: boolean; entry: number; offset: number; overlay: HomeOverlay }>()
const items = ref<OperationResource[]>([]), paths = ref<Record<string, string>>({}), index = ref(0), touching = ref(false)
const bannerStates = ref<Record<string, 'loading' | 'rendering' | 'ready' | 'failed'>>({})
const bannerAttempts = ref<Record<string, number>>({})
const exposed = new Set<string>(), owners = new Map<string, object>()
let generation = 0, lastEntry = -1, cycle = '', timer: ReturnType<typeof globalThis.setTimeout> | undefined
let advanceTimer: ReturnType<typeof globalThis.setTimeout> | undefined
let queuedRetry: string | undefined
let boundScope = '', boundUser: string | undefined
let swiped = false, touchOrigin: { x: number; y: number } | undefined
let navigating = false
const reducedMotion = typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
const selectedBanner = computed(() => items.value[index.value])
const nextBanner = computed(() => items.value.length > 1 ? items.value[(index.value + 1) % items.value.length] : undefined)
const previewBanner = computed(() => { const layer = props.overlay.state.value; return layer.kind === 'bannerPreview' ? items.value.find(item => item.id === layer.id) : undefined })
const canAdvance = computed(() => live() && !touching.value && !props.overlay.obscured.value && !reducedMotion && ready(selectedBanner.value) && ready(nextBanner.value))
const bannerHeight = `calc((750rpx - 2 * var(--linjian-space-page, 24rpx)) / ${HOME_BANNER_RATIO})`
function live() { return props.active && boundScope === scopeKey() && boundUser === session.user?.id }
function now() { return Date.now() + props.offset }
function current(v: OperationResource) { return isCurrentBanner(v, now()) }
function ready(banner: OperationResource | undefined) { return !!banner && current(banner) && bannerStates.value[banner.id] === 'ready' }
function stopAdvance() { if (advanceTimer !== undefined) globalThis.clearTimeout(advanceTimer); advanceTimer = undefined }
function scheduleAdvance() {
  stopAdvance()
  if (!canAdvance.value) return
  advanceTimer = globalThis.setTimeout(() => {
    advanceTimer = undefined
    if (!canAdvance.value || !live() || !ready(selectedBanner.value) || !ready(nextBanner.value)) return
    select((index.value + 1) % items.value.length)
  }, HOME_BANNER_INTERVAL)
}
function owner(id: string) { let value = owners.get(id); if (!value) { value = {}; owners.set(id, value) }; return value }
function reset() {
  generation++; if (timer) globalThis.clearTimeout(timer)
  stopAdvance(); queuedRetry = undefined
  const layer = props.overlay.state.value
  if (layer.kind === 'bannerPreview') props.overlay.closeBanner(layer.id)
  items.value = []; paths.value = {}; bannerStates.value = {}; bannerAttempts.value = {}; index.value = 0
  touching.value = false; swiped = false; exposed.clear()
  navigating = false
  for (const value of owners.values()) releaseImages(value)
  owners.clear()
}
function reconcile() {
  if (!props.active) { reset(); return }
  if (lastEntry !== props.entry) { reset(); lastEntry = props.entry; boundScope = scopeKey(); boundUser = session.user?.id; cycle = uuid() }
  const anchor = selectedBanner.value?.id, previous = index.value, before = items.value
  const next = props.banners.filter(current).slice(0, MAX_HOME_BANNERS)
  for (const old of before) {
    const replacement = next.find(item => item.id === old.id)
    if (!replacement || bannerImageKey(old) !== bannerImageKey(replacement)) {
      bannerAttempts.value[old.id] = (bannerAttempts.value[old.id] ?? 0) + 1
      delete paths.value[old.id]; delete bannerStates.value[old.id]
      const value = owners.get(old.id); if (value) releaseImages(value); owners.delete(old.id)
      props.overlay.closeBanner(old.id)
    }
  }
  items.value = next
  keepSelection(anchor, previous); expire()
  syncImages()
}
function loadNextImage() {
  if (!live() || Object.values(bannerStates.value).some(state => state === 'loading' || state === 'rendering')) return
  const selected = selectedBanner.value
  if (!selected) return
  const retry = queuedRetry === selected.id && bannerStates.value[selected.id] === 'failed'
  queuedRetry = undefined
  const candidate = retry || !bannerStates.value[selected.id] ? selected : nextBanner.value
  if (candidate && (retry || !bannerStates.value[candidate.id])) void loadBanner(candidate, retry)
}
function syncImages() {
  if (!props.active) return
  const previous = items.value[(index.value + items.value.length - 1) % items.value.length]
  const keep = new Set([selectedBanner.value?.id, nextBanner.value?.id, previous?.id, previewBanner.value?.id])
  for (const [id, value] of owners) {
    if (keep.has(id)) continue
    releaseImages(value); owners.delete(id); delete paths.value[id]; delete bannerStates.value[id]
    bannerAttempts.value[id] = (bannerAttempts.value[id] ?? 0) + 1
  }
  loadNextImage()
}
function metric(v: OperationResource, type: 'view' | 'click') {
  if (!live() || !current(v)) return
  const event = { event_id: uuid(), resource_id: v.id, event_type: type, display_cycle: cycle, occurred_at: new Date(now()).toISOString() }
  // Metrics are best effort and must never block rendering or navigation.
  void operationsApi.event(schoolContext.id, event).catch(() => {})
}
function expose() {
  const v = selectedBanner.value
  if (v && bannerStates.value[v.id] === 'ready' && !exposed.has(v.id) && live() && !props.overlay.obscured.value && current(v)) { exposed.add(v.id); metric(v, 'view') }
}
watch(() => props.overlay.obscured.value, () => expose())
function validBannerEvent(v: OperationResource, event: unknown) {
  const dataset = (event as { currentTarget?: { dataset?: { generation?: string | number; attempt?: string | number } } })?.currentTarget?.dataset
  return live() && current(v) && items.value.some(item => item.id === v.id) && Number(dataset?.generation) === generation && Number(dataset?.attempt) === bannerAttempts.value[v.id]
}
function imageLoaded(v: OperationResource, event: unknown) {
  if (!validBannerEvent(v, event) || bannerStates.value[v.id] !== 'rendering') return
  bannerStates.value = { ...bannerStates.value, [v.id]: 'ready' }
  expose(); loadNextImage()
}
function imageFailed(v: OperationResource, event: unknown) {
  if (!validBannerEvent(v, event) || !['rendering', 'ready'].includes(bannerStates.value[v.id] ?? '')) return
  removeBannerImage(schoolContext.id, v)
  bannerStates.value = { ...bannerStates.value, [v.id]: 'failed' }
  props.overlay.closeBanner(v.id)
  loadNextImage()
}
async function loadBanner(v: OperationResource, retry = false) {
  if (!props.active || !items.value.some(item => item.id === v.id && bannerImageKey(item) === bannerImageKey(v) && current(item)) || (!retry && bannerStates.value[v.id])) return
  const key = scopeKey(), turn = generation, school = schoolContext.id, user = session.user?.id
  const attempt = (bannerAttempts.value[v.id] ?? 0) + 1
  bannerAttempts.value = { ...bannerAttempts.value, [v.id]: attempt }
  bannerStates.value = { ...bannerStates.value, [v.id]: 'loading' }
  const valid = () => props.active && key === scopeKey() && turn === generation && user === session.user?.id && items.value.some(item => item.id === v.id && bannerImageKey(item) === bannerImageKey(v) && current(item)) && bannerAttempts.value[v.id] === attempt
  try {
    if (retry) removeBannerImage(school, v)
    const path = await bannerImagePath(school, v, owner(v.id), v.id === selectedBanner.value?.id ? 'visible' : 'background')
    if (!valid()) return
    paths.value = { ...paths.value, [v.id]: path }
    bannerStates.value = { ...bannerStates.value, [v.id]: 'rendering' }
  } catch {
    if (!valid()) return
    bannerStates.value = { ...bannerStates.value, [v.id]: 'failed' }
    loadNextImage()
  }
}
function retryBanner(v: OperationResource) {
  if (selectedBanner.value?.id !== v.id || bannerStates.value[v.id] !== 'failed') return
  queuedRetry = v.id
  loadNextImage()
}
function select(next: number) {
  if (index.value === next) return
  queuedRetry = undefined
  index.value = next; syncImages(); expose()
}
function changed(e: { detail: { current: number; source?: string } }) {
  const next = e.detail.current
  if (e.detail.source !== 'touch' || !Number.isInteger(next) || next < 0 || next >= items.value.length) return
  swiped = true
  select(next)
}
function touchStart(event: { touches?: { clientX: number; clientY: number }[] }) {
  touching.value = true; swiped = false
  const point = event.touches?.[0]
  touchOrigin = point ? { x: point.clientX, y: point.clientY } : undefined
}
function touchMove(event: { touches?: { clientX: number; clientY: number }[] }) {
  const point = event.touches?.[0]
  if (point && touchOrigin && (Math.abs(point.clientX - touchOrigin.x) > 8 || Math.abs(point.clientY - touchOrigin.y) > 8)) swiped = true
}
function touchEnd() { touching.value = false; touchOrigin = undefined }
function keepSelection(id: string | undefined, previous: number) {
  const next = items.value.findIndex(item => item.id === id)
  index.value = next >= 0 ? next : Math.max(0, Math.min(previous, items.value.length - 1))
  const layer = props.overlay.state.value
  if (layer.kind === 'bannerPreview' && !items.value.some(item => item.id === layer.id)) props.overlay.closeBanner(layer.id)
  expose()
}
function expire() {
  if (timer) globalThis.clearTimeout(timer)
  const deadlines = items.value.map(v => v.ends_at ? Date.parse(v.ends_at) : Infinity).filter(v => v > now() && Number.isFinite(v))
  if (deadlines.length) timer = globalThis.setTimeout(() => {
    if (!props.active) return
    reconcile();
  }, Math.min(Math.min(...deadlines) - now() + 10, 2147483647))
}
function click(v: OperationResource, fromImage = true) {
  if (!live() || !current(v) || props.overlay.obscured.value || (fromImage && swiped) || selectedBanner.value?.id !== v.id || bannerStates.value[v.id] !== 'ready' || !paths.value[v.id]) return
  const action = v.action
  if (action?.kind === 'none' || (action?.kind === 'internal_page' && action.page === 'feed')) {
    if (props.overlay.openBanner(v.id)) metric(v, 'click')
    return
  }
  if (action?.kind !== 'internal_page' || action.page !== 'post' || typeof action.object_id !== 'string' || !validPostTarget(schoolContext.id, action.object_id)) {
    uni.showToast({ title: '广告入口不可用', icon: 'none' }); return
  }
  if (v.action_available === false) { uni.showToast({ title: '目标内容已不可用', icon: 'none' }); return }
  if (navigating) return
  navigating = true
  const turn = generation, scope = scopeKey(), user = session.user?.id
  metric(v, 'click')
  void executeBannerAction(action, schoolContext.id)
    .catch(() => { if (turn === generation && scope === scopeKey() && user === session.user?.id && live()) uni.showToast({ title: '帖子详情打开失败，请重试', icon: 'none' }) })
    .finally(() => { if (turn === generation) navigating = false })
}
watch(() => props.overlay.state.value, syncImages)
watch([selectedBanner, nextBanner, canAdvance], scheduleAdvance)
watch([() => props.banners, () => props.active, () => props.entry, () => props.offset], reconcile, { immediate: true, flush: 'sync' })
onUnmounted(reset)
</script>
<template>
  <view>
    <swiper v-if="items.length" class="home-banners" :style="{ height: bannerHeight }" :circular="items.length > 1" :indicator-dots="items.length > 1" :duration="HOME_BANNER_DURATION" :current="index" @change="changed" @touchstart="touchStart" @touchmove="touchMove" @touchend="touchEnd" @touchcancel="touchEnd">
      <swiper-item v-for="v in items" :key="v.id">
        <image v-if="paths[v.id] && bannerStates[v.id] !== 'failed' && bannerStates[v.id] !== 'loading'" :key="bannerAttempts[v.id]" :src="paths[v.id]" :alt="v.title" :data-generation="generation" :data-attempt="bannerAttempts[v.id]" mode="aspectFit" class="banner-image" @load="imageLoaded(v, $event)" @error="imageFailed(v, $event)" @tap.stop="click(v)" />
        <view v-else class="banner-placeholder"><text>{{ bannerStates[v.id] === 'failed' ? '广告图片加载失败' : '广告图片加载中…' }}</text><button v-if="bannerStates[v.id] === 'failed'" size="mini" @tap.stop="retryBanner(v)">重试广告图片</button></view>
      </swiper-item>
    </swiper>
    <view v-if="selectedBanner && selectedBanner.action?.kind === 'internal_page' && selectedBanner.action.page === 'post'" class="banner-action">
      <text class="action-text">{{ selectedBanner.title }}</text><button class="action-button lj-button--multiline" size="mini" :disabled="selectedBanner.action_available === false" @tap.stop="click(selectedBanner, false)">{{ selectedBanner.action_available === false ? '目标内容已不可用' : '查看详情' }}</button>
    </view>
    <BannerPreview v-if="previewBanner && paths[previewBanner.id]" :key="previewBanner.id" :source="paths[previewBanner.id]" :title="previewBanner.title" @close="props.overlay.closeBanner(previewBanner.id)" />
  </view>
</template>
<style scoped>
.home-banners { width: 100%; background: #f3f4f6; border-radius: var(--linjian-radius-card); overflow: hidden; margin-bottom: 12rpx; }
.banner-image { width: 100%; height: 100%; }
.banner-placeholder { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8rpx; font-size: 24rpx; }
.banner-action { display: flex; align-items: center; gap: 16rpx; margin-bottom: 12rpx; }
.banner-action .action-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.banner-action .action-button { flex-shrink: 0; min-height: var(--linjian-button-height); }
</style>
