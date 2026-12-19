<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted, getCurrentInstance } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import { imagePath, releaseImages, invalidateImage, retainImage } from './files'
import { onScopeChange } from '../school-context/context'
const props = withDefaults(defineProps<{ school: string; source: string; sources?: string[]; gallery?: boolean; thumbnail?: boolean; crop?: boolean; wide?: boolean; variant?: 'detail' | 'feed' }>(), { variant: 'detail' })
const previewSources = computed(() => props.gallery && !props.thumbnail && props.sources?.includes(props.source) ? props.sources : [props.source])
const previewLabel = computed(() => previewSources.value.length > 1 ? `查看第 ${previewSources.value.indexOf(props.source) + 1} 张图片，共 ${previewSources.value.length} 张` : '查看图片')
const local = ref(''),
  error = ref(false),
  attempt = ref(0)
const downloadVariant = computed(() => props.variant === 'feed' ? 'feed' : undefined)
let generation = 0
let retried = false
const owner = {}
let previewOwner: object | undefined
function releasePreview() {
  if (previewOwner) releaseImages(previewOwner)
  previewOwner = undefined
}
const instance = getCurrentInstance()
let mounted = false
let visible = true
let previewing = false
let observer: ReturnType<typeof uni.createIntersectionObserver> | undefined
function disconnect() { observer?.disconnect(); observer = undefined }
const stop = onScopeChange(() => {
  generation++
  previewing = false
  disconnect()
  releaseImages(owner)
  releasePreview()
  local.value = ''
  error.value = false
})
onUnmounted(() => {
  mounted = false
  visible = false
  generation++
  disconnect()
  releaseImages(owner)
  releasePreview()
  stop()
})
onHide(() => {
  visible = false
  generation++
  disconnect()
  if (!previewing) { releaseImages(owner); releasePreview() }
})
onShow(() => {
  previewing = false
  if (visible) return
  visible = true
  const retained = local.value && !error.value && retainImage(props.school, props.source, owner, downloadVariant.value, local.value)
  releasePreview()
  if (retained) return
  schedule()
})
async function load() {
  if (!visible) return
  disconnect()
  const turn = ++generation
  local.value = ''
  error.value = false
  try {
    const path = await imagePath(props.school, props.source, owner, downloadVariant.value)
    if (turn === generation) { attempt.value = turn; local.value = path }
  } catch {
    if (turn === generation) {
      error.value = true
    }
  }
}
function failed(event: unknown) {
  const target = (event as { currentTarget?: { dataset?: { attempt?: number | string } } } | undefined)?.currentTarget
  if (!local.value || Number(target?.dataset?.attempt) !== attempt.value) return
  invalidateImage(props.school, props.source, downloadVariant.value, local.value)
  local.value = ''
  if (visible && !retried) { retried = true; void load(); return }
  error.value = true
}
function schedule() {
  generation++
  disconnect()
  releaseImages(owner)
  local.value = ''
  error.value = false
  retried = false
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
watch([() => props.school, () => props.source, downloadVariant], schedule)
let opening = false
let previewVersion = 0
watch(() => JSON.stringify(previewSources.value), () => { previewVersion++ })
async function preview() {
  if (!local.value || !visible || opening) return
  opening = true
  const turn = generation
  const version = previewVersion
  const lease = {}
  releasePreview()
  previewOwner = lease
  const school = props.school, source = props.source, sources = [...previewSources.value]
  const current = () => turn === generation && version === previewVersion && visible && mounted
  try {
    const original = imagePath(school, source, lease, undefined, 'interaction')
    let paths: string[], path: string
    if (sources.length > 1) {
      try {
        paths = await Promise.all(sources.map(item => item === source ? original : imagePath(school, item, lease, undefined, 'interaction')))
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
    if (current()) uni.showToast({ title: '高清图加载失败，请重试', icon: 'none' })
  } finally {
    opening = false
    if (!previewing && previewOwner === lease) releasePreview()
  }
}
</script>
<template>
  <view class="private-image-slot" :class="{ 'gallery-slot': gallery || thumbnail, 'upload-image-slot': thumbnail, 'wide-slot': wide && gallery }">
  <image v-if="local && !error" :key="attempt" :data-attempt="attempt" class="post-image" :class="{ 'feed-image': variant === 'feed' }" :src="local" :aria-label="previewLabel" :mode="crop ? 'aspectFill' : thumbnail ? 'aspectFit' : variant === 'feed' || gallery ? 'aspectFill' : 'widthFix'" @error="failed" @tap.stop="preview" />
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
