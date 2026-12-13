<script setup lang="ts">
const props = withDefaults(defineProps<{
  modelValue: string
  placeholder: string
  maxlength?: number
  disabled?: boolean
  submitDisabled?: boolean
  showClear?: boolean
  focus?: boolean
  searchLabel?: string
  appearance?: 'default' | 'inline' | 'following'
}>(), { maxlength: -1, disabled: undefined, submitDisabled: undefined, showClear: false, focus: false, searchLabel: '搜索', appearance: 'default' })
const emit = defineEmits<{
  'update:modelValue': [value: string]
  submit: []
  clear: []
  focus: [event: unknown]
  blur: [event: unknown]
}>()
function input(event: unknown) {
  if (!props.disabled) emit('update:modelValue', (event as { detail: { value: string } }).detail.value)
}
function submit() { if (!props.disabled && !props.submitDisabled) emit('submit') }
function clear() { if (!props.disabled) emit('clear') }
</script>
<template>
  <view class="search-control" :class="{ 'search-control-inline': appearance !== 'default', 'search-control-following': appearance === 'following' }">
    <view class="search-field">
      <button v-if="appearance !== 'default'" class="search-icon-action" :class="{ 'search-icon-disabled': disabled || submitDisabled }" :aria-label="searchLabel" :disabled="disabled || submitDisabled" hover-class="search-icon-pressed" @tap="submit"><slot name="search-icon"><view class="search-symbol" aria-hidden="true" /></slot></button>
      <input
        class="search-input"
        :value="modelValue"
        :placeholder="placeholder"
        :aria-label="placeholder"
        placeholder-class="search-placeholder"
        :maxlength="maxlength"
        :disabled="disabled"
        :focus="focus"
        confirm-type="search"
        @input="input"
        @confirm="submit"
        @focus="emit('focus', $event)"
        @blur="emit('blur', $event)"
      />
      <button v-if="appearance !== 'default' && showClear" class="search-icon-action" aria-label="清除搜索" :disabled="disabled" hover-class="search-icon-pressed" @tap="clear"><text aria-hidden="true">×</text></button>
    </view>
    <template v-if="appearance === 'default'">
      <button class="search-action" :disabled="disabled || submitDisabled" @tap="submit"><slot name="search-icon" />{{ searchLabel }}</button>
      <button v-if="showClear" class="search-action" :disabled="disabled" @tap="clear">清空</button>
    </template>
    <slot name="suffix" />
  </view>
</template>
<style scoped>
.search-control { display: flex; align-items: stretch; gap: 8px; width: 100%; min-width: 0; padding: 8px 0; margin: 0 0 8px; box-sizing: border-box; }
.search-field { display: flex; align-items: center; flex: 1 1 0%; min-width: 0; min-height: 32px; padding: 0 10px; box-sizing: border-box; border: 1px solid #d5dce6; border-radius: 6px; background: #f3f5f8; }
/* 原生输入占满边框内的30px；不再用20px高度裁切字形，也不在零宽外壳内按百分比伸缩。 */
.search-input { display: block; width: 100%; min-width: 0; height: 30px; min-height: 0; padding: 0; margin: 0; border: 0; box-sizing: border-box; background: transparent; color: #1f2937; font-size: 14px; line-height: normal; }
.search-placeholder { color: #687386; font-size: 14px; }
.search-action { display: flex; align-items: center; justify-content: center; align-self: stretch; flex: 0 0 auto; gap: 6px; min-width: 48px; max-width: 50%; min-height: 32px; margin: 0; padding: 5px 10px; box-sizing: border-box; border: 1px solid #d5dce6; border-radius: 6px; background: #fff; color: #1f2937; font-size: 14px; line-height: 20px; font-weight: 500; text-align: center; }
.search-action::after { border: 0; }
.search-control-inline { align-items: center; flex-wrap: wrap; gap: 8px; padding: 0; margin: 0 0 12px; }
.search-control-inline .search-field { flex: 1 1 144px; min-height: 44px; padding: 0; border: 0; border-radius: 16rpx; }
.search-control-inline .search-input { flex: 1; width: 0; height: auto; min-height: 44px; line-height: 1.5; padding: 10px 8px 10px 0; }
.search-control-following { padding: 8rpx; border-radius: 28rpx; background: #fff; }
.search-control-following .search-field { flex-basis: 164px; border-radius: 24rpx; background: #f4f3f7; }
.search-icon-action { display: flex; align-items: center; justify-content: center; align-self: stretch; flex: 0 0 44px; width: 44px; min-width: 44px; min-height: 44px; max-width: none; margin: 0; padding: 0; border: 0; border-radius: 16rpx; background: transparent; color: var(--linjian-color-muted, #6b7280); font-size: 22px; line-height: 1.5; }
.search-icon-action::after { border: 0; }
.search-icon-disabled { border: 0; background: transparent; opacity: .5; }
.search-symbol { position: relative; width: 14px; height: 14px; border: 1.5px solid currentColor; border-radius: 50%; }
.search-symbol::after { content: ''; position: absolute; width: 6px; height: 1.5px; background: currentColor; right: -5px; bottom: -2px; transform: rotate(45deg); }
.search-icon-pressed { opacity: .6; }
</style>
