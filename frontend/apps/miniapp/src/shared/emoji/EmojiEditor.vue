<script setup lang="ts">
import { createCancellation } from '../cancellation'
import { nextTick, ref, watch, onUnmounted, computed } from 'vue'
import { insertEmoji, platformEmoji, type Segment } from '@linjian/emoji-data'
import { emojiApi } from '../../features/emoji/api'
import EmojiText from './EmojiText.vue'
const props = withDefaults(defineProps<{ modelValue: string; school: string; limit: number; disabled?: boolean; focus?: boolean; placeholder?: string; adjustPosition?: boolean }>(), { adjustPosition: true })
const emit = defineEmits<{ 'update:modelValue': [value: string]; blur: [] }>()
const open = ref(false), preview = ref(false), focused = ref(!!props.focus)
const cursor = ref(-1), parts = ref<Segment[]>(), error = ref(''), loading = ref(false)
let choosing = false
let selectionRequest = 0
let selected = { start: props.modelValue.length, end: props.modelValue.length }
let timer: ReturnType<typeof setTimeout> | undefined
let controller: ReturnType<typeof createCancellation> | undefined
const over = computed(() => [...props.modelValue.trim()].length > props.limit)
watch(() => props.focus, value => { focused.value = !!value; if (!value) open.value = false })
watch(() => props.disabled, value => { if (value) { open.value = false; focused.value = false } })
function input(raw: unknown) {
  const event = raw as { detail: { value: string; cursor?: number } }
  choosing = false; selectionRequest++; cursor.value = -1
  selected = { start: event.detail.cursor ?? event.detail.value.length, end: event.detail.cursor ?? event.detail.value.length }
  emit('update:modelValue', event.detail.value)
  return event.detail.value
}
function blur(raw: unknown) {
  const event = raw as { detail: { cursor?: number } }
  if (!choosing && typeof event.detail.cursor === 'number' && event.detail.cursor >= 0) selected = { start: event.detail.cursor, end: event.detail.cursor }
  focused.value = false; emit('blur')
}
async function insert(unicode: string) {
  if (props.disabled) return
  const result = insertEmoji(props.modelValue, unicode, selected.start, selected.end, props.limit)
  if (!result) { error.value = `最多 ${props.limit} 字，无法插入该表情`; return }
  choosing = false; selectionRequest++
  emit('update:modelValue', result.text)
  selected = { start: result.cursor, end: result.cursor }
  focused.value = false; open.value = false; error.value = ''; cursor.value = result.cursor
  await nextTick(); focused.value = true
}
function captureSelection() {
  if (props.disabled || choosing) return
  choosing = true
  const request = ++selectionRequest
  uni.getSelectedTextRange?.({ success: range => {
    if (request === selectionRequest && choosing && typeof range.start === 'number' && typeof range.end === 'number' && range.start >= 0 && range.end >= range.start) {
      selected = { start: range.start, end: range.end }
    }
  } })
}
function toggle() {
  if (props.disabled) return
  if (!open.value) captureSelection()
  else { choosing = false; selectionRequest++ }
  open.value = !open.value; focused.value = false; uni.hideKeyboard?.()
}
function stop() { globalThis.clearTimeout(timer); controller?.abort() }
watch(() => [preview.value, props.modelValue, props.school], () => {
  stop(); parts.value = undefined; loading.value = false; error.value = ''
  if (!preview.value) return
  const active = createCancellation(); controller = active; loading.value = true
  timer = setTimeout(() => {
    void emojiApi.preview(props.school, props.modelValue, active.signal).then(value => { if (!active.signal.aborted) parts.value = value })
      .catch(() => { if (!active.signal.aborted) error.value = '预览暂不可用，正文已保留' })
      .finally(() => { if (!active.signal.aborted) loading.value = false })
  }, 250)
})
function close() { choosing = false; selectionRequest++; stop(); open.value = false; preview.value = false; focused.value = false; error.value = '' }
defineExpose({ close })
onUnmounted(stop)
</script>
<template>
  <view class="platform-emoji-editor">
    <textarea :value="modelValue" :disabled="disabled" :focus="focused" :cursor="cursor" :selection-start="cursor" :selection-end="cursor" :adjust-position="adjustPosition" :maxlength="-1" class="input emoji-input" :placeholder="placeholder" @input="input" @blur="blur" />
    <view class="emoji-toolbar"><button size="mini" :disabled="disabled" aria-label="选择表情" @touchstart="captureSelection" @tap="toggle">表情</button><button class="lj-button--multiline" size="mini" :disabled="disabled" @tap="preview = !preview">{{ preview ? '收起预览' : '预览效果' }}</button><text :class="over ? 'error' : 'muted'">{{ [...modelValue.trim()].length }}/{{ limit }}</text></view>
    <text v-if="over || error" class="error">{{ over ? `最多 ${limit} 字，请删减后提交` : error }}</text>
    <view v-if="open" class="emoji-grid"><button v-for="item in platformEmoji" :key="item.id" :aria-label="item.label" :disabled="disabled" @tap="insert(item.unicode)"><EmojiText :text="item.unicode" /></button></view>
    <text v-if="open" class="muted emoji-credits">Twemoji · CC BY 4.0 / Emojibase · MIT</text>
    <view v-if="preview" class="emoji-preview"><text v-if="loading">正在预览…</text><EmojiText v-else-if="parts" text="" :segments="parts" /><text v-else>{{ error || '暂无预览' }}</text></view>
  </view>
</template>
<style scoped>
.emoji-credits { display: block; font-size: 20rpx; margin-top: 8rpx; }
.emoji-input { width: 100%; min-height: 180rpx; box-sizing: border-box; margin: 16rpx 0; }
.emoji-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 12rpx; margin: 12rpx 0; font-size: 24rpx; }
.emoji-toolbar button { margin: 0; min-width: 48px; min-height: var(--linjian-button-height); display: flex; align-items: center; justify-content: center; }
.emoji-grid { display: grid; grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 4rpx; max-height: 400rpx; overflow-y: auto; }
.emoji-grid button { min-height: 44px; min-width: 0; border: 0; padding: 0; margin: 0; width: 100%; font-size: 20px; background: #f8fafc; overflow-wrap: anywhere; line-height: 1.3; }
.emoji-grid button::after { border: 0; }
.emoji-preview { padding: 16rpx; margin: 12rpx 0; border: 1px solid #e5e7eb; border-radius: 8rpx; white-space: pre-wrap; max-height: 400rpx; overflow-y: auto; }
</style>
