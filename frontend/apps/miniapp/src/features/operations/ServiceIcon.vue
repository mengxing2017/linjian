<script setup lang="ts">
import { computed, ref } from 'vue'
import type { IconVisual } from './api'
import { fallbackIcon, operationIcon } from './icon-visual'

const props = defineProps<{ name: string; namespace?: 'home' | 'service'; visual?: IconVisual; label?: string }>()
const selected = computed(() => operationIcon(props.namespace ?? 'service', props.name, props.visual))
const failed = ref(''), fallbackFailed = ref(false)
const icon = computed(() => failed.value === selected.value.asset ? fallbackIcon : selected.value)
const initial = computed(() => Array.from(props.label ?? '')[0] ?? '·')
function onError() {
  if (icon.value.asset === fallbackIcon.asset) fallbackFailed.value = true
  else failed.value = selected.value.asset
}
</script>

<template>
  <view class="operation-icon" aria-hidden="true" :style="{ background: `linear-gradient(145deg, ${icon.colors[1]}, ${icon.colors[2]})` }">
    <text v-if="icon.asset === 'fallback' && fallbackFailed">{{ initial }}</text>
    <image v-else :key="icon.asset" class="operation-icon-image" :src="`/static/operation-icons/v2/${icon.asset}.png`" mode="aspectFit" @error="onError" />
  </view>
</template>

<style scoped>
.operation-icon { display: flex; flex: none; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 8px; color: white; font-size: 13px; }
.operation-icon-image { width: 18px; height: 18px; }
</style>
