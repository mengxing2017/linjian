<script setup lang="ts">
import { computed, ref, watch } from 'vue'
const props = defineProps<{ source: string; title: string; imageMenu?: boolean; closeLabel?: string }>()
const emit = defineEmits<{ close: []; imageError: [] }>()
const scale = ref(1), resetKey = ref(0)
const direction = computed(() => scale.value > 1 ? 'all' : 'none')
function reset() { scale.value = 1; resetKey.value++ }
function scaled(event: { detail: { scale: number } }) { scale.value = event.detail.scale }
type TouchEvent = { touches?: Array<{ clientX: number; clientY: number }> }
let origin: { x: number; y: number } | undefined
let gesture = false, started = 0
function touchStart(event: TouchEvent) {
  if ((event.touches?.length ?? 0) !== 1) { gesture = true; return }
  const point = event.touches![0]
  origin = { x: point.clientX, y: point.clientY }; gesture = false; started = Date.now()
}
function touchMove(event: TouchEvent) {
  const point = event.touches?.[0]
  if ((event.touches?.length ?? 0) !== 1 || !point || !origin || Math.abs(point.clientX - origin.x) > 8 || Math.abs(point.clientY - origin.y) > 8) gesture = true
}
function touchCancel() { gesture = true; origin = undefined }
function imageTap() {
  if (gesture || (started && Date.now() - started >= 500)) { gesture = false; started = 0; return }
  started = 0
  if (scale.value > 1) reset()
  else emit('close')
}
watch(() => props.source, reset)
</script>
<template>
  <view class="image-preview" role="dialog" aria-modal="true" :aria-label="props.title" @touchmove.stop.prevent>
    <view class="preview-toolbar">
      <text class="preview-title">{{ title }}</text>
      <button v-if="source" class="tool-button" size="mini" @tap.stop="reset">还原</button>
      <button class="tool-button lj-button--multiline" size="mini" @tap.stop="emit('close')">{{ closeLabel ?? '关闭' }}</button>
    </view>
    <movable-area v-if="source" class="preview-area" scale-area>
      <movable-view :key="resetKey" class="preview-image" :direction="direction" scale :scale-min="1" :scale-max="3" :scale-value="scale" :x="0" :y="0" @scale="scaled" @touchstart="touchStart" @touchmove="touchMove" @touchcancel="touchCancel" @tap.stop="imageTap">
        <image :src="source" :alt="title" mode="aspectFit" :show-menu-by-longpress="imageMenu" class="preview-image" @error="emit('imageError')" />
      </movable-view>
    </movable-area>
    <view v-else class="preview-area preview-placeholder"><slot /></view>
    <slot name="footer" />
    <text v-if="source" class="preview-help">轻点还原或返回，双指缩放，放大后可拖动</text>
  </view>
</template>
<style scoped>
.image-preview { position: fixed; inset: 0; z-index: 2000; display: flex; flex-direction: column; padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom); box-sizing: border-box; background: #111827; color: #fff; }
.preview-toolbar { display: flex; align-items: center; gap: 16rpx; padding: 20rpx; flex-shrink: 0; }
.preview-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview-toolbar .tool-button { margin: 0; min-width: 48px; min-height: var(--linjian-button-height); }
.preview-area { flex: 1; min-height: 0; width: 100%; overflow: hidden; }
.preview-placeholder { display: flex; align-items: center; justify-content: center; }
.preview-image { width: 100%; height: 100%; }
.preview-help { text-align: center; font-size: 24rpx; padding: 20rpx; flex-shrink: 0; }
</style>
