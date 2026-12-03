<script setup lang="ts">
import { ref, shallowRef, computed, onUnmounted, watch } from 'vue'
import { operationsApi, MAX_HOME_BANNERS, HOME_BANNER_RATIO, HOME_BANNER_INTERVAL, HOME_BANNER_DURATION, type Display, type OperationResource } from './api'
import { uuid, shouldPopup, popupKey } from './policy'
import { imagePath, releaseImages, invalidateImage } from '../media/files'
import { mapConcurrent } from '../../shared/concurrency'
import { executeBannerAction } from './banner-actions'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import BannerPreview from './BannerPreview.vue'
const data = shallowRef<Display>(), paths = ref<Record<string, string>>({}), index = ref(0), qrVisible = ref(false), qrPath = ref('')
const error = ref('')
const emit = defineEmits<{ qrcodeAvailable: [available: boolean] }>()
const qrLoading = ref(false), qrRendering = ref(false), qrError = ref(''), qrAttempt = ref(0)
let qrPending: Promise<void> | undefined, qrInteracted = false
const active = ref(false)
let loading = false, generation = 0, cycle = '', offset = 0, timer: ReturnType<typeof globalThis.setTimeout> | undefined
const exposed = new Set<string>()
const bannerStates = ref<Record<string, 'loading' | 'rendering' | 'ready' | 'failed'>>({})
const bannerAttempts = ref<Record<string, number>>({})
const previewId = ref(''), touching = ref(false)
let swiped = false, touchOrigin: { x: number; y: number } | undefined
const reducedMotion = typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
const selectedBanner = computed(() => data.value?.banners[index.value])
const previewBanner = computed(() => data.value?.banners.find(item => item.id === previewId.value))
const autoplay = computed(() => active.value && (data.value?.banners.length ?? 0) > 1 && !touching.value && !qrVisible.value && !previewId.value && !reducedMotion && !!selectedBanner.value && bannerStates.value[selectedBanner.value.id] === 'ready')
const bannerHeight = `calc((750rpx - 2 * var(--linjian-space-page, 24rpx)) / ${HOME_BANNER_RATIO})`
const imageOwner = {}
const qrOwner = {}
function now() { return Date.now() + offset }
function current(v: OperationResource) { return v.active && (!v.starts_at || Date.parse(v.starts_at) <= now()) && (!v.ends_at || Date.parse(v.ends_at) > now()) }
watch(() => data.value?.qrcode, qr => emit('qrcodeAvailable', !!qr && current(qr)), { immediate: true, flush: 'sync' })
function reset() { generation++; data.value = undefined; paths.value = {}; qrVisible.value = false; qrPath.value = ''; qrLoading.value = false; qrRendering.value = false; qrError.value = ''; qrPending = undefined; qrInteracted = false; index.value = 0; bannerStates.value = {}; bannerAttempts.value = {}; previewId.value = ''; touching.value = false; swiped = false; exposed.clear(); releaseImages(imageOwner); releaseImages(qrOwner); if (timer) globalThis.clearTimeout(timer) }
const stop = onScopeChange(() => { reset(); active.value = false; loading = false })
watch(() => session.user?.id, () => { active.value = false; loading = false; reset() }, { flush: 'sync' })
onUnmounted(() => { stop(); reset(); active.value = false })
function metric(v: OperationResource, type: 'view' | 'click') {
  if (!active.value || !current(v)) return
  const event = { event_id: uuid(), resource_id: v.id, event_type: type, display_cycle: cycle, occurred_at: new Date(now()).toISOString() }
  // Metrics are best effort and must never block rendering or navigation.
  void operationsApi.event(schoolContext.id, event).catch(() => {})
}
function expose() {
  const v = selectedBanner.value
  if (v && bannerStates.value[v.id] === 'ready' && !exposed.has(v.id) && active.value && !qrVisible.value && !previewId.value && current(v)) { exposed.add(v.id); metric(v, 'view') }
}
watch([qrVisible, previewId], () => expose())
function validBannerEvent(v: OperationResource, event: unknown) {
  const dataset = (event as { currentTarget?: { dataset?: { generation?: string | number; attempt?: string | number } } })?.currentTarget?.dataset
  return active.value && current(v) && data.value?.banners.some(item => item.id === v.id) && Number(dataset?.generation) === generation && Number(dataset?.attempt) === bannerAttempts.value[v.id]
}
function imageLoaded(v: OperationResource, event: unknown) { if (validBannerEvent(v, event) && bannerStates.value[v.id] === 'rendering') { bannerStates.value = { ...bannerStates.value, [v.id]: 'ready' }; expose() } }
function imageFailed(v: OperationResource, event: unknown) {
  if (!validBannerEvent(v, event) || !['rendering', 'ready'].includes(bannerStates.value[v.id] ?? '')) return
  bannerStates.value = { ...bannerStates.value, [v.id]: 'failed' }
  if (previewId.value === v.id) previewId.value = ''
}
async function loadBanner(v: OperationResource, retry = false) {
  if (!active.value || !current(v) || (!retry && bannerStates.value[v.id])) return
  const key = scopeKey(), turn = generation, school = schoolContext.id, user = session.user?.id
  const attempt = (bannerAttempts.value[v.id] ?? 0) + 1
  bannerAttempts.value = { ...bannerAttempts.value, [v.id]: attempt }
  bannerStates.value = { ...bannerStates.value, [v.id]: 'loading' }
  const valid = () => active.value && key === scopeKey() && turn === generation && user === session.user?.id && current(v) && data.value?.banners.some(item => item.id === v.id) && bannerAttempts.value[v.id] === attempt
  try {
    if (!v.image_url) throw new Error('广告图片不可用')
    if (retry) invalidateImage(school, v.image_url)
    const path = await imagePath(school, v.image_url, imageOwner, undefined, v.id === selectedBanner.value?.id ? 'visible' : 'background')
    if (!valid()) return
    paths.value = { ...paths.value, [v.id]: path }
    bannerStates.value = { ...bannerStates.value, [v.id]: 'rendering' }
  } catch { if (valid()) bannerStates.value = { ...bannerStates.value, [v.id]: 'failed' } }
}
function retryBanner(v: OperationResource) { if (bannerStates.value[v.id] === 'failed') void loadBanner(v, true) }
function changed(e: { detail: { current: number; source?: string } }) {
  const next = e.detail.current
  if (!Number.isInteger(next) || next < 0 || next >= (data.value?.banners.length ?? 0)) return
  if (e.detail.source === 'touch') swiped = true
  index.value = next; expose()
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
  const next = data.value?.banners.findIndex(item => item.id === id) ?? -1
  index.value = next >= 0 ? next : Math.max(0, Math.min(previous, (data.value?.banners.length ?? 1) - 1))
  if (!previewBanner.value || !current(previewBanner.value)) previewId.value = ''
  expose()
}
function expire() {
  if (timer) globalThis.clearTimeout(timer)
  const deadlines = [...(data.value?.banners ?? []), ...(data.value?.qrcode ? [data.value.qrcode] : [])].map(v => v.ends_at ? Date.parse(v.ends_at) : Infinity).filter(v => v > now() && Number.isFinite(v))
  if (deadlines.length) timer = globalThis.setTimeout(() => {
    if (!active.value || !data.value) return
    const id = selectedBanner.value?.id, previous = index.value, v = data.value
    data.value = { ...v, qrcode: v.qrcode && current(v.qrcode) ? v.qrcode : null, banners: v.banners.filter(current) }
    if (!data.value.qrcode) { qrVisible.value = false; qrPath.value = '' }
    keepSelection(id, previous); expire()
  }, Math.min(Math.min(...deadlines) - now() + 10, 2147483647))
}
function loadQr(automatic = false): Promise<void> {
  if (qrPending) return qrPending
  const qr = data.value?.qrcode, school = schoolContext.id, user = session.user?.id
  if (!active.value || !qr || !current(qr) || !user) return Promise.resolve()
  const key = scopeKey(), turn = generation
  qrAttempt.value++; qrLoading.value = true; qrRendering.value = false; qrError.value = ''; qrPath.value = ''
  const attempt = qrAttempt.value
  const valid = () => key === scopeKey() && turn === generation && attempt === qrAttempt.value && active.value && session.user?.id === user && data.value?.qrcode?.id === qr.id && current(qr)
  const request = Promise.resolve().then(async () => {
    try {
      if (!valid()) return
      if (!qr.image_url) throw new Error('二维码图片不可用')
      const path = await imagePath(school, qr.image_url, qrOwner, undefined, automatic ? 'visible' : 'interaction')
      if (!valid()) return
      qrPath.value = path; qrRendering.value = true
      const last = Number(uni.getStorageSync(popupKey(user, school, qr.id))) || 0
      if (automatic && !qrInteracted && shouldPopup(qr, last, now())) qrVisible.value = true
    } catch { if (valid()) qrError.value = '二维码加载失败，点击重试' }
    finally { if (turn === generation && attempt === qrAttempt.value) qrLoading.value = false; if (qrPending === request) qrPending = undefined }
  })
  qrPending = request
  return request
}
async function show(force = false) {
  if ((active.value && !force) || loading || !schoolContext.id || !session.user) return
  const anchor = selectedBanner.value?.id, previous = index.value
  active.value = true; loading = true; reset(); cycle = uuid(); error.value = ''
  const key = scopeKey(), turn = generation, school = schoolContext.id, userId = session.user.id
  try {
    const v = await operationsApi.display(school, force, key)
    if (key !== scopeKey() || turn !== generation || !active.value || userId !== session.user?.id) return
    offset = Date.parse(v.server_time) - Date.now(); data.value = { ...v, banners: v.banners.filter(current).slice(0, MAX_HOME_BANNERS) }
    keepSelection(anchor, previous)
    expire()
    const qr = v.qrcode
    const user = session.user
    if (qr && user && shouldPopup(qr, Number(uni.getStorageSync(popupKey(user.id, school, qr.id))) || 0, now())) {
      qrVisible.value = true
      void loadQr(true)
    }
    await mapConcurrent(data.value.banners, resource => loadBanner(resource), () => key === scopeKey() && turn === generation && active.value)
  } catch (e) { if (key === scopeKey() && turn === generation) error.value = e instanceof Error ? e.message : '展示配置加载失败' }
  finally { if (turn === generation) loading = false }
}
function currentQrEvent(event: unknown) {
  const dataset = (event as { currentTarget?: { dataset?: { generation?: string | number; resource?: string; attempt?: string | number } } } | null)?.currentTarget?.dataset
  return active.value && qrVisible.value && Number(dataset?.generation) === generation && dataset?.resource === data.value?.qrcode?.id && Number(dataset?.attempt) === qrAttempt.value
}
function qrLoaded(event: unknown) {
  const qr = data.value?.qrcode
  if (currentQrEvent(event) && qrPath.value && !qrError.value && qr && current(qr) && session.user) { qrRendering.value = false; uni.setStorageSync(popupKey(session.user.id, schoolContext.id, qr.id), now()) }
}
function manual() { if (active.value && data.value?.qrcode && current(data.value.qrcode)) { qrInteracted = true; if (!qrVisible.value && qrPath.value) qrRendering.value = true; qrVisible.value = true; if (!qrPath.value && !qrError.value) void loadQr() } else uni.showToast({ title: '本校群二维码暂未配置', icon: 'none' }) }
function qrFailed(event: unknown) { if (currentQrEvent(event)) { const source = data.value?.qrcode?.image_url; if (source) invalidateImage(schoolContext.id, source); qrPath.value = ''; qrRendering.value = false; qrError.value = '二维码加载失败，点击重试' } }
function closeQr() {
  qrInteracted = true; qrVisible.value = false
  if (qrLoading.value) { qrAttempt.value++; qrPending = undefined; qrLoading.value = false; qrRendering.value = false; releaseImages(qrOwner) }
}
function click(v: OperationResource) {
  if (!active.value || !current(v) || qrVisible.value || previewId.value || swiped || selectedBanner.value?.id !== v.id || bannerStates.value[v.id] !== 'ready' || !paths.value[v.id]) return
  metric(v, 'click'); previewId.value = v.id
}
function details(v: OperationResource) {
  if (!active.value || !current(v) || qrVisible.value || previewId.value || selectedBanner.value?.id !== v.id || v.action?.kind !== 'internal_page') return
  if (v.action_available === false) { uni.showToast({ title: '目标内容已不可用', icon: 'none' }); return }
  metric(v, 'click')
  void executeBannerAction(v.action).catch(() => uni.showToast({ title: '站内页面不可用', icon: 'none' }))
}
function previewQr() { if(qrPath.value) uni.previewImage({urls:[qrPath.value]}) }
function hide() { active.value = false; loading = false; reset() }
defineExpose({ show, hide, manual, refresh: () => show(true) })
</script>
<template>
  <view>
    <swiper v-if="data?.banners.length" class="home-banners" :style="{ height: bannerHeight }" :autoplay="autoplay" :circular="data.banners.length > 1" :indicator-dots="data.banners.length > 1" :interval="HOME_BANNER_INTERVAL" :duration="HOME_BANNER_DURATION" :current="index" @change="changed" @touchstart="touchStart" @touchmove="touchMove" @touchend="touchEnd" @touchcancel="touchEnd">
      <swiper-item v-for="v in data.banners" :key="v.id">
        <image v-if="paths[v.id] && bannerStates[v.id] !== 'failed' && bannerStates[v.id] !== 'loading'" :key="bannerAttempts[v.id]" :src="paths[v.id]" :alt="v.title" :data-generation="generation" :data-attempt="bannerAttempts[v.id]" mode="aspectFit" class="banner-image" @load="imageLoaded(v, $event)" @error="imageFailed(v, $event)" @tap.stop="click(v)" />
        <view v-else class="banner-placeholder"><text>{{ bannerStates[v.id] === 'failed' ? '广告图片加载失败' : '广告图片加载中…' }}</text><button v-if="bannerStates[v.id] === 'failed'" size="mini" @tap.stop="retryBanner(v)">重试广告图片</button></view>
      </swiper-item>
    </swiper>
    <view v-if="selectedBanner && selectedBanner.action?.kind === 'internal_page'" class="banner-action">
      <text>{{ selectedBanner.title }}</text><button size="mini" :disabled="selectedBanner.action_available === false" @tap.stop="details(selectedBanner)">{{ selectedBanner.action_available === false ? '目标内容已不可用' : '查看详情' }}</button>
    </view>
    <BannerPreview v-if="previewBanner && paths[previewBanner.id]" :key="previewBanner.id" :source="paths[previewBanner.id]" :title="previewBanner.title" @close="previewId = ''" />
    <view v-if="error" class="muted" @tap="show(true)">展示配置加载失败，点击重试</view>
    <view v-if="qrVisible && data?.qrcode" class="operations-mask" @tap="closeQr"><view class="operations-dialog" @tap.stop>
      <text class="heading">{{ data.qrcode.title }}</text><text>{{ data.qrcode.content }}</text>
      <text v-if="qrLoading || qrRendering" class="muted">二维码加载中…</text>
      <view v-if="qrError"><text class="error">{{ qrError }}</text><button @tap="loadQr()">重试二维码</button></view>
      <image v-if="qrPath" :key="qrAttempt" :src="qrPath" :data-generation="generation" :data-resource="data.qrcode.id" :data-attempt="qrAttempt" mode="aspectFit" style="width: 100%; height: 500rpx" @load="qrLoaded" @error="qrFailed" @tap="previewQr" />
      <button @tap="closeQr">关闭</button>
    </view></view>
  </view>
</template>
<style scoped>
.home-banners { width: 100%; background: #f3f4f6; border-radius: var(--linjian-radius-card); overflow: hidden; margin-bottom: 12rpx; }
.banner-image { width: 100%; height: 100%; }
.banner-placeholder { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8rpx; font-size: 24rpx; }
.banner-action { display: flex; align-items: center; gap: 16rpx; margin-bottom: 12rpx; }
.banner-action text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.banner-action button { flex-shrink: 0; min-height: 44px; }
.operations-mask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100;display:flex;align-items:center;justify-content:center}.operations-dialog{width:80%;padding:30rpx;background:white;border-radius:20rpx;display:flex;flex-direction:column;gap:20rpx}
</style>
