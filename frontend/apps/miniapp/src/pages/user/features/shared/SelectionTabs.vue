<script setup lang="ts" generic="T extends string">
withDefaults(defineProps<{
  items: readonly { id: T; label: string }[]
  modelValue: T
  label: string
  idPrefix?: string
  appearance?: 'default' | 'underline'
}>(), { idPrefix: 'linjian-tab', appearance: 'default' })
const emit = defineEmits<{ select: [value: T] }>()
</script>
<template>
  <scroll-view class="selection-tabs" :class="{ 'selection-tabs-underline': appearance === 'underline' }" scroll-x :show-scrollbar="false" :scroll-into-view="`${idPrefix}-${modelValue}`">
    <view class="selection-track" role="tablist" :aria-label="label">
      <button v-for="item in items" :id="`${idPrefix}-${item.id}`" :key="item.id" class="selection-tab"
        :class="{ 'selection-tab-active': item.id === modelValue }" role="tab" :aria-selected="item.id === modelValue"
        :aria-label="`${item.label}${item.id === modelValue ? '，已选中' : ''}`" @tap="emit('select', item.id)">
        <text class="selection-tab-label">{{ item.label }}</text>
      </button>
    </view>
  </scroll-view>
</template>
<style scoped>
.selection-tabs { width: 100%; margin-bottom: 12px; border: 0; background: transparent; box-shadow: none; }
.selection-track { display: flex; gap: 8px; min-width: 100%; width: max-content; box-sizing: border-box; }
.selection-tab { flex: 1 0 auto; display: flex; align-items: center; justify-content: center; min-width: 44px; min-height: 36px; margin: 0; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; box-shadow: none; color: #4b5563; font-size: 14px; line-height: 20px; white-space: nowrap; }
.selection-tab::after { border: 0; box-shadow: none; }
.selection-tab.selection-tab-active { border: 0; background: var(--primary); color: var(--notification-tab-text, var(--school-theme-text, #fff)); font-weight: 600; }
.selection-tabs-underline .selection-track { gap: 24px; }
.selection-tabs-underline .selection-tab { flex: 0 0 auto; min-height: 44px; padding: 0 4px; border-radius: 0; }
.selection-tabs-underline .selection-tab-active { background: transparent; color: var(--primary); }
.selection-tabs-underline .selection-tab-label { position: relative; padding: 12px 0; }
.selection-tabs-underline .selection-tab-active .selection-tab-label::after { content: ''; position: absolute; bottom: 3px; left: 0; right: 0; height: 3px; border-radius: 3px; background: var(--primary); }
</style>
