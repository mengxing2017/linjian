<script setup lang="ts">
import { ref, shallowRef, onUnmounted, watch } from 'vue'
import { operationsApi, type Display, type OperationResource } from './api'
import { uuid, shouldPopup, popupKey } from './policy'
import { imagePath, releaseImages, invalidateImage } from '../media/files'
import { mapConcurrent } from '../../shared/concurrency'
import { executeBannerAction } from './banner-actions'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
const data = shallowRef<Display>(), paths = ref<Record<string, string>>({}), index = ref(0), qrVisible = ref(false), qrPath = ref('')
const error = ref('')
const emit = defineEmits<{ qrcodeAvailable: [available: boolean] }>()
const qrLoading = ref(false), qrRendering = ref(false), qrError = ref(''), qrAttempt = ref(0)
let qrPending: Promise<void> | undefined, qrInteracted = false
let active = false, loading = false, generation = 0, cycle = '', offset = 0, timer: ReturnType<typeof globalThis.setTimeout> | undefined
const loaded = new Set<string>(), exposed = new Set<string>()
const imageOwner = {}
const qrOwner = {}
function now() { return Date.now() + offset }
function current(v: OperationResource) { return v.active && (!v.starts_at || Date.parse(v.starts_at) <= now()) && (!v.ends_at || Date.parse(v.ends_at) > now()) }
watch(() => data.value?.qrcode, qr => emit('qrcodeAvailable', !!qr && current(qr)), { immediate: true, flush: 'sync' })
function reset() { generation++; data.value = undefined; paths.value = {}; qrVisible.value = false; qrPath.value = ''; qrLoading.value = false; qrRendering.value = false; qrError.value = ''; qrPending = undefined; qrInteracted = false; index.value = 0; loaded.clear(); exposed.clear(); releaseImages(imageOwner); releaseImages(qrOwner); if (timer) globalThis.clearTimeout(timer) }
const stop = onScopeChange(() => { reset(); active = false; loading = false })
onUnmounted(() => { stop(); reset(); active = false })
function metric(v: OperationResource, type: 'view' | 'click') {
  if (!active || !current(v)) return
  const event = { event_id: uuid(), resource_id: v.id, event_type: type, display_cycle: cycle, occurred_at: new Date(now()).toISOString() }
  // Metrics are best effort and must never block rendering or navigation.
  void operationsApi.event(schoolContext.id, event).catch(() => {})
}
function expose() { const v = data.value?.banners[index.value]; if (v && loaded.has(v.id) && !exposed.has(v.id) && active) { exposed.add(v.id); metric(v, 'view') } }
function imageLoaded(v: OperationResource) { loaded.add(v.id); expose() }
function changed(e: { detail: { current: number } }) { index.value = e.detail.current; expose() }
function expire() {
  const deadlines = [...(data.value?.banners ?? []), ...(data.value?.qrcode ? [data.value.qrcode] : [])].map(v => v.ends_at ? Date.parse(v.ends_at) : Infinity).filter(v => v > now() && Number.isFinite(v))
  if (deadlines.length) timer = globalThis.setTimeout(() => { if (!active) return; const v = data.value; if (v) { data.value = { ...v, qrcode: v.qrcode && current(v.qrcode) ? v.qrcode : null, banners: v.banners.filter(current) }; if (!data.value.qrcode) { qrVisible.value = false; qrPath.value = '' } }; index.value = 0; expire() }, Math.min(Math.min(...deadlines) - now() + 10, 2147483647))
}
function loadQr(automatic = false): Promise<void> {
  if (qrPending) return qrPending
  const qr = data.value?.qrcode, school = schoolContext.id, user = session.user?.id
  if (!active || !qr || !current(qr) || !user) return Promise.resolve()
  const key = scopeKey(), turn = generation
  qrAttempt.value++; qrLoading.value = true; qrRendering.value = false; qrError.value = ''; qrPath.value = ''
  const attempt = qrAttempt.value
  const valid = () => key === scopeKey() && turn === generation && attempt === qrAttempt.value && active && session.user?.id === user && data.value?.qrcode?.id === qr.id && current(qr)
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
  if ((active && !force) || loading || !schoolContext.id || !session.user) return
  active = true; loading = true; reset(); cycle = uuid(); error.value = ''
  const key = scopeKey(), turn = generation, school = schoolContext.id
  try {
    const v = await operationsApi.display(school, force, key)
    if (key !== scopeKey() || turn !== generation || !active) return
    offset = Date.parse(v.server_time) - Date.now(); data.value = v
    expire()
    const qr = v.qrcode
    const user = session.user
    if (qr && user && shouldPopup(qr, Number(uni.getStorageSync(popupKey(user.id, school, qr.id))) || 0, now())) {
      qrVisible.value = true
      void loadQr(true)
    }
    await mapConcurrent(v.banners, async resource => {
      if (!resource.image_url) return undefined
      try {
        const path = await imagePath(school, resource.image_url, imageOwner, undefined, resource.id === v.banners[0]?.id ? 'visible' : 'background')
        if (key === scopeKey() && turn === generation && active) paths.value = { ...paths.value, [resource.id]: path }
      } catch { return undefined }
    }, () => key === scopeKey() && turn === generation && active)
  } catch (e) { if (key === scopeKey() && turn === generation) error.value = e instanceof Error ? e.message : '展示配置加载失败' }
  finally { if (turn === generation) loading = false }
}
function currentQrEvent(event: unknown) {
  const dataset = (event as { currentTarget?: { dataset?: { generation?: string | number; resource?: string; attempt?: string | number } } } | null)?.currentTarget?.dataset
  return active && qrVisible.value && Number(dataset?.generation) === generation && dataset?.resource === data.value?.qrcode?.id && Number(dataset?.attempt) === qrAttempt.value
}
function qrLoaded(event: unknown) {
  const qr = data.value?.qrcode
  if (currentQrEvent(event) && qrPath.value && !qrError.value && qr && current(qr) && session.user) { qrRendering.value = false; uni.setStorageSync(popupKey(session.user.id, schoolContext.id, qr.id), now()) }
}
function manual() { if (active && data.value?.qrcode && current(data.value.qrcode)) { qrInteracted = true; if (!qrVisible.value && qrPath.value) qrRendering.value = true; qrVisible.value = true; if (!qrPath.value && !qrError.value) void loadQr() } else uni.showToast({ title: '本校群二维码暂未配置', icon: 'none' }) }
function qrFailed(event: unknown) { if (currentQrEvent(event)) { const source = data.value?.qrcode?.image_url; if (source) invalidateImage(schoolContext.id, source); qrPath.value = ''; qrRendering.value = false; qrError.value = '二维码加载失败，点击重试' } }
function closeQr() {
  qrInteracted = true; qrVisible.value = false
  if (qrLoading.value) { qrAttempt.value++; qrPending = undefined; qrLoading.value = false; qrRendering.value = false; releaseImages(qrOwner) }
}
function click(v: OperationResource) { if (!active || !current(v)) return; metric(v, 'click'); if (v.action_available === false) { uni.showToast({ title: '目标内容已不可用', icon: 'none' }); return }; void executeBannerAction(v.action).catch(() => uni.showToast({ title: '站内页面不可用', icon: 'none' })) }
function previewQr() { if(qrPath.value) uni.previewImage({urls:[qrPath.value]}) }
function hide() { active = false; loading = false; reset() }
defineExpose({ show, hide, manual, refresh: () => show(true) })
</script>
<template>
  <view>
    <swiper v-if="data?.banners.length" class="home-banners" :autoplay="active" circular indicator-dots @change="changed">
      <swiper-item v-for="v in data.banners" :key="v.id"><image v-if="paths[v.id]" :src="paths[v.id]" :alt="v.title" mode="aspectFill" style="width:100%;height:100%" @load="imageLoaded(v)" @tap="click(v)" /></swiper-item>
    </swiper>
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
.home-banners { height: 180rpx; border-radius: var(--linjian-radius-card); overflow: hidden; margin-bottom: 12rpx; }
.operations-mask{position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100;display:flex;align-items:center;justify-content:center}.operations-dialog{width:80%;padding:30rpx;background:white;border-radius:20rpx;display:flex;flex-direction:column;gap:20rpx}
</style>
