<script setup lang="ts">
import { computed, getCurrentInstance, onMounted, onUnmounted, ref, watch } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import PrivateImage from './PrivateImage.vue'
import ImagePreview from '../operations/ImagePreview.vue'
import { imagePath, invalidateImage, releaseImages, retainImage } from './files'
import { onScopeChange, scopeKey } from '../school-context/context'
const props = defineProps<{ school: string; sources: string[]; items?: { asset_id: string; url: string }[]; feed?: boolean }>()
const wide = computed(() => props.feed && props.sources.length === 2)
const slots = computed(() => {
  const assets = new Map((props.items ?? [])
    .filter(item => item.url === `/api/v1/schools/${props.school}/media/${item.asset_id}`)
    .map(item => [item.url, item.asset_id]))
  const occurrences = new Map<string, number>()
  return props.sources.map(source => {
    const identity = JSON.stringify([props.school, props.feed, assets.get(source) ?? null, source])
    const occurrence = occurrences.get(identity) ?? 0
    occurrences.set(identity, occurrence + 1)
    return { source, key: `${identity}:${occurrence}` }
  })
})
// Defer image component setup (watchers, scope listeners and observers), not just downloads.
const ready = ref(!props.feed)
const instance = getCurrentInstance()
let mounted = false, visible = true, generation = 0
let observer: ReturnType<typeof uni.createIntersectionObserver> | undefined
const preview = ref<{ index: number; thumbnail: string; path: string; failed: boolean }>()
let previewLease: object | undefined
function closePreview() {
  preview.value = undefined
  if (previewLease) releaseImages(previewLease)
  previewLease = undefined
}
async function selectPreview(index: number, thumbnail = '') {
  const source = props.sources[index]
  if (!source) return
  const lease = {}, scope = scopeKey(), school = props.school
  if (thumbnail && !retainImage(school, source, lease, 'feed', thumbnail)) thumbnail = ''
  if (previewLease) releaseImages(previewLease)
  previewLease = lease
  const live = () => previewLease === lease && scope === scopeKey() && visible && mounted
  preview.value = { index, thumbnail, path: '', failed: false }
  try {
    const path = await imagePath(school, source, lease, undefined, 'interaction')
    if (live()) preview.value = { index, thumbnail, path, failed: false }
  } catch {
    if (live()) preview.value = { index, thumbnail, path: '', failed: true }
  }
}
function previewSource(source: string, path: string) { void selectPreview(props.sources.indexOf(source), path) }
function failPreview() {
  const frame = preview.value
  const source = frame && props.sources[frame.index]
  if (frame && source) {
    if (frame.path) invalidateImage(props.school, source, undefined, frame.path)
    const loadingOriginal = !frame.path && !frame.failed
    preview.value = { ...frame, thumbnail: frame.path ? frame.thumbnail : '', path: '', failed: !loadingOriginal }
  }
}
const stopScope = onScopeChange(closePreview)
function disconnect() { generation++; observer?.disconnect(); observer = undefined }
function observe() {
  disconnect()
  if (!props.feed || !mounted || !visible || !props.sources.length) return
  if (!instance?.proxy || typeof uni.createIntersectionObserver !== 'function') { ready.value = true; return }
  const turn = generation
  try {
    const createObserver = uni.createIntersectionObserver as unknown as (
      component: Parameters<typeof uni.createIntersectionObserver>[0],
      options: { nativeMode: true },
    ) => ReturnType<typeof uni.createIntersectionObserver>
    observer = createObserver(instance.proxy, { nativeMode: true })
    observer.relativeToViewport({ top: 300, bottom: 300 }).observe('.post-gallery', result => {
      if (generation !== turn) return
      ready.value = !props.feed || result.intersectionRatio > 0
    })
  } catch { disconnect(); ready.value = true }
}
watch([() => props.school, () => props.feed, () => props.sources.length > 0], () => { ready.value = !props.feed; observe() })
onMounted(() => { mounted = true; observe() })
watch(() => JSON.stringify([props.school, props.sources]), closePreview, { flush: 'sync' })
onHide(() => { visible = false; disconnect(); closePreview() })
onShow(() => { visible = true; observe() })
onUnmounted(() => { mounted = false; disconnect(); closePreview(); stopScope() })
</script>
<template>
  <view v-if="sources.length" class="post-gallery" :class="{ single: sources.length === 1, wide }">
    <template v-if="ready"><PrivateImage v-for="slot in slots" :key="slot.key" :school="school" :source="slot.source" :sources="sources" :variant="feed ? 'feed' : 'detail'" :wide="wide" gallery @gallery-preview="previewSource" /></template>
    <view v-else v-for="slot in slots" :key="slot.key" class="gallery-placeholder" aria-label="图片待加载" />
  </view>
  <page-container v-if="preview" :show="true" position="center" :duration="0" custom-style="height: 100%; background: #111827;" @beforeleave="closePreview">
    <ImagePreview v-if="preview" :source="preview.path || preview.thumbnail" :title="`帖子图片 ${preview.index + 1} / ${sources.length}`" @close="closePreview" @image-error="failPreview">
      <text role="status">{{ preview.failed ? '原图加载失败' : '正在加载原图…' }}</text>
      <template #footer>
        <view class="gallery-preview-actions">
          <button size="mini" :disabled="preview.index === 0" @tap.stop="selectPreview(preview.index - 1)">上一张</button>
          <text v-if="!preview.path && preview.thumbnail && !preview.failed" role="status">正在加载原图…</text>
          <button v-if="preview.failed" size="mini" @tap.stop="selectPreview(preview.index, preview.thumbnail)">重试原图</button>
          <button size="mini" :disabled="preview.index === sources.length - 1" @tap.stop="selectPreview(preview.index + 1)">下一张</button>
        </view>
      </template>
    </ImagePreview>
  </page-container>
</template>
<style scoped>
.post-gallery { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12rpx; margin-top: 20rpx; }
.post-gallery.single { grid-template-columns: minmax(0, 360rpx); }
.post-gallery.wide { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.gallery-placeholder { width: 100%; height: 0; padding-bottom: 100%; background: #eef1f5; border-radius: 12rpx; }
.wide .gallery-placeholder { padding-bottom: 50%; }
.gallery-preview-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 16rpx; padding: 14rpx; }
</style>
