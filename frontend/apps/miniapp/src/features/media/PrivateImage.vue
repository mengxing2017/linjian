<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted, getCurrentInstance } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import { imagePath, releaseImages, invalidateImage } from './files'
import { onScopeChange } from '../school-context/context'
const props = withDefaults(defineProps<{ school: string; source: string; sources?: string[]; gallery?: boolean; thumbnail?: boolean; crop?: boolean; variant?: 'detail' | 'feed' }>(), { variant: 'detail' })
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
  observer = uni.createIntersectionObserver(instance.proxy)
  observer.relativeToViewport({ top: 300, bottom: 300 }).observe('.private-image-slot', result => {
    if (turn === generation && result.intersectionRatio > 0) void load()
  })
}
onMounted(() => { mounted = true; schedule() })
watch(
  () => [props.school, props.source, props.variant],
  schedule,
  { immediate: true },
)
let opening = false
async function preview() {
  if (!local.value || !visible || opening) return
  opening = true
  const turn = generation
  try {
    const path = await imagePath(props.school, props.source, owner, undefined, 'interaction')
    if (turn === generation) {
      previewing = true
      await uni.previewImage({ urls: [path], current: path })
    }
  } catch {
    previewing = false
    if (!visible) releaseImages(owner)
    if (turn === generation) uni.showToast({ title: '高清图加载失败，请重试', icon: 'none' })
  } finally { opening = false }
}
async function previewAll() {
  const turn = generation
  if (!visible || opening) return
  opening = true
  try {
    const paths = await Promise.all((props.sources ?? [props.source]).map(source => imagePath(props.school, source, owner, undefined, 'interaction')))
    if (turn === generation) {
      previewing = true
      await uni.previewImage({ urls: paths, current: paths[(props.sources ?? []).indexOf(props.source)] ?? paths[0] })
    }
  } catch {
    previewing = false
    if (!visible) releaseImages(owner)
    if (turn === generation) uni.showToast({ title: '组图加载失败，可点击图片查看单张原图', icon: 'none' })
  } finally { opening = false }
}
</script>
<template>
  <view class="private-image-slot" :class="{ 'gallery-slot': gallery || thumbnail, 'upload-image-slot': thumbnail }">
  <image v-if="local && !error" class="post-image" :class="{ 'feed-image': variant === 'feed' }" :src="local" aria-label="查看单张原图" :mode="crop ? 'aspectFill' : thumbnail ? 'aspectFit' : variant === 'feed' || gallery ? 'aspectFill' : 'widthFix'" @error="failed" @tap.stop="preview" />
  <view v-else class="image-placeholder" :class="{ 'feed-placeholder': variant === 'feed' }" :role="error ? 'button' : undefined" :aria-label="error ? '图片加载失败，点击重试' : '图片加载中'" @tap.stop="error && load()">
    {{ error ? '图片加载失败，点击重试' : '图片加载中…' }}
  </view>
  <button v-if="local && sources && sources.length > 1" class="all-images" size="mini" @tap.stop="previewAll">查看组图</button>
  </view>
</template>
<style scoped>
.gallery-slot { position: relative; width: 100%; height: 0; padding-bottom: 100%; min-width: 0; overflow: hidden; border-radius: 12rpx; }
.all-images { position: absolute; bottom: 0; right: 0; z-index: 1; font-size: 14px; line-height: 20px; padding: 0 10px; }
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
