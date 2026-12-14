<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted, getCurrentInstance } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import { imagePath, releaseImages, invalidateImage } from './files'
import { onScopeChange } from '../school-context/context'
const props = withDefaults(defineProps<{ school: string; source: string; sources?: string[]; gallery?: boolean; thumbnail?: boolean; crop?: boolean; wide?: boolean; variant?: 'detail' | 'feed' }>(), { variant: 'detail' })
const previewSources = computed(() => props.gallery && !props.thumbnail && props.sources?.includes(props.source) ? props.sources : [props.source])
const previewLabel = computed(() => previewSources.value.length > 1 ? `查看第 ${previewSources.value.indexOf(props.source) + 1} 张图片，共 ${previewSources.value.length} 张` : '查看图片')
const local = ref(''),
  error = ref(false)
let generation = 0
const owner = {}
const instance = getCurrentInstance()
let mounted = false
let visible = true
let previewing = false
let observer: ReturnType<typeof uni.createIntersectionObserver> | undefined
function disconnect() { observer?.disconnect(); observer = undefined }
const stop = onScopeChange(() => {
  generation++
  disconnect()
  releaseImages(owner)
  local.value = ''
  error.value = false
})
onUnmounted(() => {
  mounted = false
  visible = false
  generation++
  disconnect()
  releaseImages(owner)
  stop()
})
onHide(() => {
  visible = false
  generation++
  disconnect()
  if (!previewing) releaseImages(owner)
})
onShow(() => {
  previewing = false
  if (visible) return
  visible = true
  schedule()
})
async function load() {
  if (!visible) return
  disconnect()
  const turn = ++generation
  local.value = ''
  error.value = false
  try {
    const path = await imagePath(props.school, props.source, owner, props.variant === 'feed' ? 'feed' : undefined)
    if (turn === generation) local.value = path
  } catch {
    if (turn === generation) {
      error.value = true
    }
  }
}
function failed() {
  invalidateImage(props.school, props.source, props.variant === 'feed' ? 'feed' : undefined)
  error.value = true
}
function schedule() {
  generation++
  disconnect()
  releaseImages(owner)
  local.value = ''
  error.value = false
  if (!mounted || !visible) return
  if (props.variant !== 'feed' || !instance?.proxy || typeof uni.createIntersectionObserver !== 'function') {
    void load()
    return
  }
  const turn = generation
  const createObserver = uni.createIntersectionObserver as unknown as (
    component: Parameters<typeof uni.createIntersectionObserver>[0],
    options: { nativeMode: true },
  ) => ReturnType<typeof uni.createIntersectionObserver>
  observer = createObserver(instance.proxy, { nativeMode: true })
  observer.relativeToViewport({ top: 300, bottom: 300 }).observe('.private-image-slot', result => {
    if (turn === generation && result.intersectionRatio > 0) void load()
  })
}
onMounted(() => { mounted = true; schedule() })
watch(
  () => [props.school, props.source, props.variant, props.gallery, props.thumbnail, ...(props.sources ?? [])],
  schedule,
  { immediate: true },
)
let opening = false
async function preview() {
  if (!local.value || !visible || opening) return
  opening = true
  const turn = generation
  const school = props.school, source = props.source, sources = [...previewSources.value]
  const current = () => turn === generation && visible && mounted
  try {
    const original = imagePath(school, source, owner, undefined, 'interaction')
    let paths: string[], path: string
    if (sources.length > 1) {
      try {
        paths = await Promise.all(sources.map(item => item === source ? original : imagePath(school, item, owner, undefined, 'interaction')))
        path = paths[sources.indexOf(source)]
      } catch {
        if (!current()) return
        path = await original
        if (!current()) return
        paths = [path]
        uni.showToast({ title: '部分图片暂不可用，已打开当前图片', icon: 'none' })
      }
    } else {
      path = await original
      paths = [path]
    }
    if (current()) {
      previewing = true
      await uni.previewImage({ urls: paths, current: path })
    }
  } catch {
    previewing = false
    if (!visible) releaseImages(owner)
    if (current()) uni.showToast({ title: '高清图加载失败，请重试', icon: 'none' })
  } finally { opening = false }
}
</script>
<template>
  <view class="private-image-slot" :class="{ 'gallery-slot': gallery || thumbnail, 'upload-image-slot': thumbnail, 'wide-slot': wide && gallery }">
  <image v-if="local && !error" class="post-image" :class="{ 'feed-image': variant === 'feed' }" :src="local" :aria-label="previewLabel" :mode="crop ? 'aspectFill' : thumbnail ? 'aspectFit' : variant === 'feed' || gallery ? 'aspectFill' : 'widthFix'" @error="failed" @tap.stop="preview" />
  <view v-else class="image-placeholder" :class="{ 'feed-placeholder': variant === 'feed' }" :role="error ? 'button' : undefined" :aria-label="error ? '图片加载失败，点击重试' : '图片加载中'" @tap.stop="error && load()">
    {{ error ? '图片加载失败，点击重试' : '图片加载中…' }}
  </view>
  </view>
</template>
<style scoped>
.gallery-slot { position: relative; width: 100%; height: 0; padding-bottom: 100%; min-width: 0; overflow: hidden; border-radius: 12rpx; }
.gallery-slot.wide-slot { padding-bottom: 50%; }
.gallery-slot .post-image, .gallery-slot .image-placeholder { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; box-sizing: border-box; }
.upload-image-slot .image-placeholder { display: flex; align-items: center; justify-content: center; padding: 8rpx; font-size: var(--linjian-font-caption); }
.feed-image, .feed-placeholder {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 152rpx;
  height: 152rpx;
  box-sizing: border-box;
  margin: 0;
  border-radius: 12rpx;
}
.feed-placeholder { padding: 12rpx; font-size: var(--linjian-font-caption); line-height: 1.4; }
</style>
