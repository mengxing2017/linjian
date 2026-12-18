<script setup lang="ts">
import { computed } from 'vue'
const props = withDefaults(defineProps<{ layers: { id: number; path: string; visible: boolean }[]; size?: number }>(), { size: 120 })
const emit = defineEmits<{ loaded: [id: number]; failed: [id: number] }>()
const style = computed(() => ({ width: `${props.size}rpx`, height: `${props.size}rpx` }))
</script>
<template>
  <view class="avatar-frame" :style="style" aria-hidden="true">
    <image v-if="!layers.some(layer => layer.visible)" class="avatar-layer" src="/static/images/avatar.png" mode="aspectFill" />
    <image v-for="layer in layers" :key="layer.id" class="avatar-layer" :class="{ 'avatar-pending': !layer.visible }" :src="layer.path" mode="aspectFill" @load="emit('loaded', layer.id)" @error="emit('failed', layer.id)" />
  </view>
</template>
<style scoped>
.avatar-frame { position: relative; flex-shrink: 0; border-radius: 50%; overflow: hidden; }
.avatar-layer { position: absolute; inset: 0; width: 100%; height: 100%; }
.avatar-pending { opacity: 0; pointer-events: none; }
</style>
