<script setup lang="ts">
import { computed, getCurrentInstance, onMounted, onUnmounted, ref, watch } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import PrivateImage from './PrivateImage.vue'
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
onHide(() => { visible = false; disconnect() })
onShow(() => { visible = true; observe() })
onUnmounted(() => { mounted = false; disconnect() })
</script>
<template>
  <view v-if="sources.length" class="post-gallery" :class="{ single: sources.length === 1, wide }">
    <template v-if="ready"><PrivateImage v-for="slot in slots" :key="slot.key" :school="school" :source="slot.source" :sources="sources" :variant="feed ? 'feed' : 'detail'" :wide="wide" gallery /></template>
    <view v-else v-for="slot in slots" :key="slot.key" class="gallery-placeholder" aria-label="图片待加载" />
  </view>
</template>
<style scoped>
.post-gallery { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12rpx; margin-top: 20rpx; }
.post-gallery.single { grid-template-columns: minmax(0, 360rpx); }
.post-gallery.wide { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.gallery-placeholder { width: 100%; height: 0; padding-bottom: 100%; background: #eef1f5; border-radius: 12rpx; }
.wide .gallery-placeholder { padding-bottom: 50%; }
</style>
