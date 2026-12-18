<script setup lang="ts">
import type { RowTouch } from '../../../../features/community/use-row-swipe'

defineProps<{ enabled: boolean; expanded: boolean; busy: boolean; label: string }>()
const emit = defineEmits<{ start: [event: RowTouch]; move: [event: RowTouch]; end: []; cancel: []; remove: [] }>()
</script>

<template>
  <view class="home-deletion-row" :class="{ 'home-deletion-open': expanded && enabled }" @touchstart="event => enabled && !busy && emit('start', event)" @touchmove="event => enabled && emit('move', event)" @touchend="enabled && emit('end')" @touchcancel="enabled && emit('cancel')">
    <button v-if="enabled && expanded" class="home-delete-button lj-button--plain" :aria-label="label" :disabled="busy" @tap.stop="emit('remove')">删除</button>
    <view class="home-deletion-content"><slot /></view>
  </view>
</template>

<style scoped>
.home-deletion-row { position: relative; margin-bottom: 20rpx; overflow: hidden; border-radius: var(--linjian-radius-card); }
.home-deletion-content { position: relative; transition: transform 160ms ease-out; }
.home-deletion-content :deep(.card) { margin-bottom: 0; }
.home-deletion-open .home-deletion-content { transform: translateX(-72px); }
.home-deletion-row .home-delete-button { position: absolute; inset: 0 0 0 auto; width: 72px; height: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; color: #fff; background: #b91c1c; font-size: 14px; }
</style>
