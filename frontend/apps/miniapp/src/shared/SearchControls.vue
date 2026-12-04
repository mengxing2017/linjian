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
}>(), { maxlength: -1, disabled: undefined, submitDisabled: undefined, showClear: false, focus: false, searchLabel: '搜索' })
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
  <view class="search-control">
    <view class="search-field">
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
    </view>
    <button class="search-action" :disabled="disabled || submitDisabled" @tap="submit"><slot name="search-icon" />{{ searchLabel }}</button>
    <button v-if="showClear" class="search-action" :disabled="disabled" @tap="clear">清空</button>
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
</style>
