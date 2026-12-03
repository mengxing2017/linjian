<script setup lang="ts">
import { computed, ref } from 'vue'
const props = defineProps<{ source: string; title: string; imageMenu?: boolean; closeLabel?: string }>()
const emit = defineEmits<{ close: [] }>()
const scale = ref(1), resetKey = ref(0)
const direction = computed(() => scale.value > 1 ? 'all' : 'none')
function reset() { scale.value = 1; resetKey.value++ }
function scaled(event: { detail: { scale: number } }) { scale.value = event.detail.scale }
</script>
<template>
  <view class="image-preview" role="dialog" aria-modal="true" :aria-label="props.title" @touchmove.stop.prevent>
    <view class="preview-toolbar">
      <text class="preview-title">{{ title }}</text>
      <button class="tool-button" size="mini" @tap.stop="reset">还原</button>
      <button class="tool-button" size="mini" @tap.stop="emit('close')">{{ closeLabel ?? '关闭' }}</button>
    </view>
    <movable-area class="preview-area" scale-area>
      <movable-view :key="resetKey" class="preview-image" :direction="direction" scale :scale-min="1" :scale-max="3" :scale-value="scale" :x="0" :y="0" @scale="scaled">
        <image :src="source" :alt="title" mode="aspectFit" :show-menu-by-longpress="imageMenu" class="preview-image" />
      </movable-view>
    </movable-area>
    <text class="preview-help">双指缩放，放大后可拖动查看</text>
  </view>
</template>
<style scoped>
.image-preview { position: fixed; inset: 0; z-index: 2000; display: flex; flex-direction: column; padding-top: env(safe-area-inset-top); padding-bottom: env(safe-area-inset-bottom); box-sizing: border-box; background: #111827; color: #fff; }
.preview-toolbar { display: flex; align-items: center; gap: 16rpx; padding: 20rpx; flex-shrink: 0; }
.preview-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.preview-toolbar .tool-button { margin: 0; min-width: 44px; min-height: 44px; }
.preview-area { flex: 1; min-height: 0; width: 100%; overflow: hidden; }
.preview-image { width: 100%; height: 100%; }
.preview-help { text-align: center; font-size: 24rpx; padding: 20rpx; flex-shrink: 0; }
</style>
