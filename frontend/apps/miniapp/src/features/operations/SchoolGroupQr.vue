<script setup lang="ts">
import { computed, onUnmounted, shallowRef, ref, watch } from 'vue'
import type { OperationResource } from './api'
import type { HomeOverlay } from './use-home-overlay'
import { shouldPopup, popupKey } from './policy'
import { imagePath, releaseImages, invalidateImage } from '../media/files'
import { schoolContext, scopeKey } from '../school-context/context'
import { session } from '../identity/session'
import GroupQrPreview from './GroupQrPreview.vue'
const props = defineProps<{ qrcode: OperationResource | null; snapshotReady: boolean; active: boolean; entry: number; offset: number; overlay: HomeOverlay }>()
const emit = defineEmits<{ available: [available: boolean] }>()
const resource = shallowRef<OperationResource | null>(null), path = ref(''), loading = ref(false), rendering = ref(false), error = ref(''), attempt = ref(0)
const owner = {}
let boundScope = '', boundUser: string | undefined
let generation = 0, lastEntry = -1, automaticEntry = -1, interacted = false
let pending: Promise<void> | undefined, timer: ReturnType<typeof globalThis.setTimeout> | undefined
const visible = computed(() => props.overlay.state.value.kind === 'groupQr' && 'id' in props.overlay.state.value && props.overlay.state.value.id === resource.value?.id)
const preview = computed(() => props.overlay.state.value.kind === 'groupQrPreview' && 'id' in props.overlay.state.value && props.overlay.state.value.id === resource.value?.id)
function live() { return props.active && boundScope === scopeKey() && boundUser === session.user?.id }
function now() { return Date.now() + props.offset }
function current(value: OperationResource) { return value.active && (!value.starts_at || Date.parse(value.starts_at) <= now()) && (!value.ends_at || Date.parse(value.ends_at) > now()) }
function imageKey(value: OperationResource) { return JSON.stringify([value.id, value.image_url, value.image_ref]) }
watch(resource, value => emit('available', !!value), { immediate: true, flush: 'sync' })
function resetImage() {
  generation++; attempt.value++; pending = undefined; loading.value = false; rendering.value = false; error.value = ''; path.value = ''
  releaseImages(owner)
}
function clear() {
  if (timer) globalThis.clearTimeout(timer)
  if (resource.value) props.overlay.cancelQr(resource.value.id)
  resource.value = null; resetImage()
}
function schedule() {
  if (timer) globalThis.clearTimeout(timer)
  const deadline = resource.value?.ends_at ? Date.parse(resource.value.ends_at) : Infinity
  if (Number.isFinite(deadline)) timer = globalThis.setTimeout(() => {
    if (resource.value && !current(resource.value)) clear()
    else schedule()
  }, Math.min(Math.max(1, deadline - now() + 10), 2147483647))
}
function reconcile() {
  if (!props.active) { clear(); return }
  if (lastEntry !== props.entry) { clear(); lastEntry = props.entry; boundScope = scopeKey(); boundUser = session.user?.id; automaticEntry = -1; interacted = false }
  if (!props.snapshotReady) return
  const next = props.qrcode && current(props.qrcode) ? props.qrcode : null
  const old = resource.value
  if (!next) { automaticEntry = props.entry; clear(); return }
  if (old && imageKey(old) !== imageKey(next)) {
    props.overlay.cancelQr(old.id); resetImage()
    if (next.image_url) invalidateImage(schoolContext.id, next.image_url)
  }
  resource.value = next; schedule()
  if (automaticEntry === props.entry || !session.user) return
  automaticEntry = props.entry
  if (shouldPopup(next, Number(uni.getStorageSync(popupKey(session.user.id, schoolContext.id, next.id))) || 0, now())) request(true)
}
function request(automatic = false) {
  const value = resource.value, user = session.user?.id, school = schoolContext.id, scope = scopeKey(), turn = generation, entry = props.entry
  if (!props.active || !value || !current(value) || !user) return
  if (!automatic) interacted = true
  props.overlay.requestQr({
    id: value.id,
    valid: () => props.active && generation === turn && props.entry === entry && scopeKey() === scope && schoolContext.id === school && session.user?.id === user && resource.value?.id === value.id && current(resource.value) && (!automatic || (!interacted && shouldPopup(resource.value, Number(uni.getStorageSync(popupKey(user, school, value.id))) || 0, now()))),
    opened: () => { rendering.value = !!path.value; if (!path.value && !error.value) void load(automatic) },
  })
}
function load(automatic = false): Promise<void> {
  if (pending) return pending
  const value = resource.value, turn = generation, school = schoolContext.id, scope = scopeKey(), user = session.user?.id
  if (!props.active || !value || !current(value) || !user) return Promise.resolve()
  attempt.value++; const token = attempt.value
  loading.value = true; rendering.value = false; error.value = ''; path.value = ''
  const valid = () => props.active && turn === generation && token === attempt.value && scope === scopeKey() && user === session.user?.id && resource.value?.id === value.id && current(resource.value)
  const download = Promise.resolve().then(async () => {
    try {
      if (!valid()) return
      if (!value.image_url) throw new Error('二维码图片不可用')
      const local = await imagePath(school, value.image_url, owner, undefined, automatic ? 'visible' : 'interaction')
      if (valid()) { path.value = local; rendering.value = true }
    } catch { if (valid()) error.value = '二维码加载失败，点击重试' }
    finally { if (turn === generation && token === attempt.value) loading.value = false; if (pending === download) pending = undefined }
  })
  pending = download
  return download
}
function validEvent(event: unknown) {
  const dataset = (event as { currentTarget?: { dataset?: { generation?: string | number; resource?: string; attempt?: string | number } } } | null)?.currentTarget?.dataset
  return live() && visible.value && resource.value && current(resource.value) && Number(dataset?.generation) === generation && dataset?.resource === resource.value.id && Number(dataset?.attempt) === attempt.value
}
function loaded(event: unknown) {
  if (!validEvent(event) || !path.value || error.value || !rendering.value || !session.user || !resource.value) return
  rendering.value = false
  uni.setStorageSync(popupKey(session.user.id, schoolContext.id, resource.value.id), now())
}
function failed(event: unknown) {
  if (!validEvent(event)) return
  if (resource.value?.image_url) invalidateImage(schoolContext.id, resource.value.image_url)
  path.value = ''; rendering.value = false; error.value = '二维码加载失败，点击重试'
}
function close() {
  interacted = true
  if (resource.value) props.overlay.closeQr(resource.value.id)
  if (loading.value) { attempt.value++; pending = undefined; loading.value = false; rendering.value = false; path.value = ''; releaseImages(owner) }
}
function manual() {
  if (live() && resource.value && current(resource.value)) request()
  else uni.showToast({ title: '校内万人互助群二维码暂未配置', icon: 'none' })
}
function enlarge() { if (resource.value && path.value && !rendering.value && !error.value) props.overlay.previewQr(resource.value.id) }
watch([() => props.qrcode, () => props.snapshotReady, () => props.active, () => props.entry, () => props.offset], reconcile, { immediate: true, flush: 'sync' })
onUnmounted(clear)
defineExpose({ manual })
</script>
<template>
  <view>
    <view v-if="visible && resource" class="operations-mask" @touchmove.stop.prevent @tap="close"><view class="operations-dialog group-qr-dialog" role="dialog" aria-modal="true" :aria-label="resource.title" @tap.stop>
      <text class="heading">{{ resource.title }}</text><text>{{ resource.content }}</text>
      <text v-if="loading || rendering" class="muted">二维码加载中…</text>
      <view v-if="error"><text class="error">{{ error }}</text><button @tap="load()">重试二维码</button></view>
      <image v-if="path" :key="attempt" :src="path" :data-generation="generation" :data-resource="resource.id" :data-attempt="attempt" mode="aspectFit" show-menu-by-longpress style="width: 100%; height: 500rpx" @load="loaded" @error="failed" @tap="enlarge" />
      <button @tap="close">关闭</button>
    </view></view>
    <GroupQrPreview v-if="preview && resource && path" :source="path" :title="resource.title" @close="props.overlay.returnQr(resource.id)" />
  </view>
</template>
<style scoped>
.operations-mask { position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 2000; display: flex; align-items: center; justify-content: center; padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom); box-sizing: border-box; }
.operations-dialog { width: 80%; max-height: 85%; overflow-y: auto; padding: 30rpx; background: white; border-radius: 20rpx; display: flex; flex-direction: column; gap: 20rpx; }
</style>
