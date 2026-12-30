<script setup lang="ts">
import AppIcon from './AppIcon.vue'
import type { IconName } from './icons'
withDefaults(defineProps<{ title: string; icon?: IconName; arrow?: boolean; disabled?: boolean; danger?: boolean; centered?: boolean }>(), { arrow: true, disabled: false, danger: false, centered: false })
const emit = defineEmits<{ activate: [] }>()
</script>
<template>
  <button class="menu-item" :class="{ danger, centered, 'menu-item-disabled': disabled }" :disabled="disabled" @tap="!disabled && emit('activate')">
    <view v-if="icon" class="menu-item-icon" :class="`tone-${icon}`"><AppIcon :name="icon" :size="38" /></view>
    <text class="menu-item-title" :class="{ 'menu-item-title-centered': centered }">{{ title }}</text>
    <AppIcon v-if="arrow" name="next" :size="28" />
  </button>
</template>
<style scoped>
.menu-item { display: flex; align-items: center; gap: 20rpx; width: 100%; min-height: 44px; margin: 0; padding: 4px 2px; border: 0; font-size: 14px; box-sizing: border-box; line-height: 20px; background: #fff; border-bottom: 1rpx solid #eef1f5; border-radius: 0; }
.menu-item::after { border: 0; }
.menu-item-icon { display: flex; align-items: center; justify-content: center; flex-shrink: 0; width: 28px; height: 28px; border-radius: 20rpx; background: #eef3ff; }
.menu-item-icon :deep(.app-icon) { margin-right: 0; }
.tone-join, .tone-business { background: #fff3e6; }
.tone-service, .tone-school, .tone-privacy, .tone-privacy-policy { background: #eaf7f4; }
.menu-item-title { flex: 1; min-width: 0; text-align: left; white-space: normal; overflow-wrap: anywhere; }
.menu-item.centered { justify-content: center; text-align: center; }
.menu-item-title.menu-item-title-centered { flex: 0 1 auto; text-align: center; }
.danger { color: #bd303c; }
.menu-item.menu-item-disabled { opacity: .55; }
</style>
