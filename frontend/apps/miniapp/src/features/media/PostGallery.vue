<script setup lang="ts">
import { computed, getCurrentInstance, onMounted, onUnmounted, ref, watch } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import PrivateImage from './PrivateImage.vue'
const props = defineProps<{ school: string; sources: string[]; feed?: boolean }>()
const wide = computed(() => props.feed && props.sources.length === 2)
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
watch(() => [props.school, props.sources, props.feed], () => { ready.value = !props.feed; observe() })
onMounted(() => { mounted = true; observe() })
onHide(() => { visible = false; disconnect() })
onShow(() => { visible = true; observe() })
onUnmounted(() => { mounted = false; disconnect() })
</script>
<template>
  <view v-if="sources.length" class="post-gallery" :class="{ single: sources.length === 1, wide }">
    <template v-if="ready"><PrivateImage v-for="source in sources" :key="source" :school="school" :source="source" :sources="sources" :variant="feed ? 'feed' : 'detail'" :wide="wide" gallery /></template>
    <view v-else v-for="source in sources" :key="source" class="gallery-placeholder" aria-label="图片待加载" />
  </view>
</template>
<style scoped>
.post-gallery { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12rpx; margin-top: 20rpx; }
.post-gallery.single { grid-template-columns: minmax(0, 360rpx); }
.post-gallery.wide { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.gallery-placeholder { width: 100%; height: 0; padding-bottom: 100%; background: #eef1f5; border-radius: 12rpx; }
.wide .gallery-placeholder { padding-bottom: 50%; }
</style>
