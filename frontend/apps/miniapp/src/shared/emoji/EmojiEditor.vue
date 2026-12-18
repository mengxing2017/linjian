<script setup lang="ts">
import { nextTick, ref, watch, onUnmounted, computed } from 'vue'
import { insertEmoji, platformEmoji } from '@linjian/emoji-data'
import EmojiText from './EmojiText.vue'
const props = withDefaults(defineProps<{
  modelValue: string; school: string; limit: number; disabled?: boolean; focus?: boolean;
  placeholder?: string; active?: boolean; mode?: 'plain' | 'post' | 'comment';
  submitLabel?: string; submitDisabled?: boolean; submitting?: boolean; postCanvas?: boolean;
  layout?: 'internal' | 'external'; inputMaxHeight?: number; emojiPanelHeight?: number; allowEmptySubmit?: boolean;
}>(), { active: true, mode: 'plain', submitLabel: '发送', layout: 'internal' })
const emit = defineEmits<{ 'update:modelValue': [value: string]; blur: []; submit: [value: string]; 'keyboard-height': [height: number]; 'panel-change': [open: boolean] }>()
const open = ref(false), focused = ref(!!props.focus), keyboardHeight = ref(0)
const draft = ref(props.modelValue), cursor = ref(-1), error = ref('')
const selectionStart = ref(-1), selectionEnd = ref(-1)
const submitLocked = ref(false)
const lines = ref(2)
let choosing = false
let selectionRequest = 0
let selected = { start: props.modelValue.length, end: props.modelValue.length }
const count = computed(() => [...draft.value.trim()].length)
const over = computed(() => count.value > props.limit)
const bottom = computed(() => keyboardHeight.value && !open.value ? `${keyboardHeight.value}px` : '0px')
const canvasPadding = computed(() => `calc(${keyboardHeight.value + 100}px + env(safe-area-inset-bottom))`)
const external = computed(() => props.layout === 'external' && props.mode === 'comment')
const inputStyle = computed(() => external.value
  ? { height: `${Math.min(lines.value * 26 + 28, props.inputMaxHeight ?? 158)}px` }
  : { height: props.mode === 'comment' ? `${lines.value * 1.6 + 1.5}em` : undefined, maxHeight: !props.postCanvas && keyboardHeight.value ? `calc(100vh - ${keyboardHeight.value}px - 240rpx)` : undefined })
watch(open, value => emit('panel-change', value), { flush: 'sync' })
watch(() => props.modelValue, value => {
  if (value === draft.value) return
  draft.value = value
  if (!props.postCanvas) return
  selected = { start: value.length, end: value.length }
  cursor.value = -1
  selectionStart.value = -1
  selectionEnd.value = -1
})
watch(() => props.focus, value => {
  if (value && props.active && !props.disabled) { open.value = false; focused.value = true }
  else focused.value = false
})
watch(() => props.active, value => { if (!value) close() })
watch(() => props.school, close)
watch(() => props.disabled, value => { if (value && !props.submitting) close() })
watch(() => props.submitting, value => { if (!value) submitLocked.value = false })
function update(value: string) { draft.value = value; emit('update:modelValue', value) }
function lineChange(raw: unknown) {
  const count = Number((raw as { detail?: { lineCount?: number } }).detail?.lineCount)
  if (Number.isFinite(count)) lines.value = Math.max(2, Math.min(5, count))
}
function input(raw: unknown) {
  const event = raw as { detail: { value: string; cursor?: number } }
  choosing = false; selectionRequest++; cursor.value = -1; selectionStart.value = -1; selectionEnd.value = -1; error.value = ''
  selected = { start: event.detail.cursor ?? event.detail.value.length, end: event.detail.cursor ?? event.detail.value.length }
  update(event.detail.value)
  return event.detail.value
}
function blur(raw: unknown) {
  const event = raw as { detail: { cursor?: number } }
  if (!choosing && !open.value && typeof event.detail.cursor === 'number' && event.detail.cursor >= 0) selected = { start: event.detail.cursor, end: event.detail.cursor }
  focused.value = false; emit('blur')
}
function insert(unicode: string) {
  if (props.disabled || !props.active) return
  const result = insertEmoji(draft.value, unicode, selected.start, selected.end, props.limit)
  if (!result) { error.value = `最多 ${props.limit} 字，无法插入该表情`; return }
  selectionRequest++
  update(result.text)
  selected = { start: result.cursor, end: result.cursor }
  selectionStart.value = result.cursor; selectionEnd.value = result.cursor
  error.value = ''; cursor.value = result.cursor
}
function captureSelection() {
  if (props.disabled || !props.active || choosing || open.value) return
  choosing = true
  const request = ++selectionRequest
  uni.getSelectedTextRange?.({ success: range => {
    if (request === selectionRequest && choosing && props.active && typeof range.start === 'number' && typeof range.end === 'number' && range.start >= 0 && range.end >= range.start) {
      selected = { start: range.start, end: range.end }
    }
  } })
}
async function toggle() {
  if (props.disabled || props.submitting || !props.active) return
  if (open.value) {
    open.value = false; choosing = false
    const request = ++selectionRequest
    cursor.value = selected.end; selectionStart.value = selected.start; selectionEnd.value = selected.end
    await nextTick()
    if (request === selectionRequest && props.active && !props.disabled && !props.submitting) focused.value = true
  } else {
    captureSelection(); open.value = true; focused.value = false
    keyboardHeight.value = 0; emit('keyboard-height', 0); uni.hideKeyboard?.()
  }
}
async function focusCanvas() {
  if (props.disabled || props.submitting || !props.active) return
  if (open.value) return toggle()

  if (!focused.value) {
    focused.value = true
    return
  }

  const request = ++selectionRequest
  focused.value = false
  await nextTick()
  if (request === selectionRequest && props.active && !props.disabled && !props.submitting) {
    focused.value = true
  }
}
function focusInput() {
  if (!props.active || props.disabled) return
  open.value = false; choosing = false; selectionRequest++; focused.value = true
}
function submit(raw?: unknown) {
  if (props.disabled || props.submitDisabled || props.submitting || submitLocked.value || !props.active) return
  const value = (raw as { detail?: { value?: { content?: string } } } | undefined)?.detail?.value?.content
  if (!open.value && typeof value === 'string') update(value)
  if ((!props.allowEmptySubmit && !draft.value.trim()) || over.value) return
  submitLocked.value = true
  emit('submit', draft.value)
  void nextTick(() => { if (!props.submitting) submitLocked.value = false })
}
function keyboardChanged(result: { height: number }) {
  if (!props.active || open.value) return
  keyboardHeight.value = Number.isFinite(result.height) ? Math.max(0, result.height) : 0
  emit('keyboard-height', keyboardHeight.value)
}
function close() {
  choosing = false; selectionRequest++; open.value = false; focused.value = false; error.value = ''
  submitLocked.value = false
  keyboardHeight.value = 0; emit('keyboard-height', 0)
}
uni.onKeyboardHeightChange?.(keyboardChanged)
defineExpose({ close })
onUnmounted(() => { close(); uni.offKeyboardHeightChange?.(keyboardChanged) })
</script>
<template>
  <form class="platform-emoji-editor" :class="[`composer-${mode}`, { 'composer-canvas': postCanvas, 'composer-external': external }]" :style="postCanvas ? { paddingBottom: canvasPadding } : mode === 'comment' && !external ? { paddingBottom: keyboardHeight && !open ? bottom : 'env(safe-area-inset-bottom)' } : undefined" @submit="mode === 'post' && submit($event)">
    <slot name="before-input" />
    <textarea name="content" :aria-label="mode === 'post' ? '正文' : undefined" :aria-required="mode === 'post' ? true : undefined" :value="draft" :disabled="disabled || !active" :focus="focused" :cursor="cursor" :selection-start="selectionStart" :selection-end="selectionEnd" :auto-height="postCanvas" :adjust-position="postCanvas" :cursor-spacing="postCanvas ? 80 : 0" :fixed="mode === 'comment'" :hold-keyboard="true" :show-confirm-bar="false" :maxlength="-1" class="input emoji-input" :style="inputStyle" :placeholder="placeholder" @linechange="lineChange" @input="input" @focus="focusInput" @blur="blur" />
    <slot name="after-input" />
    <view v-if="postCanvas" class="composer-canvas-space" aria-hidden="true" @tap="focusCanvas" />
    <view v-if="postCanvas && open" class="composer-canvas-panel-space" aria-hidden="true" />
    <view class="composer-controls" :class="{ 'composer-controls-fixed': mode === 'post' }" :style="mode === 'post' ? { bottom, display: active ? undefined : 'none', paddingBottom: keyboardHeight && !open ? '0px' : 'env(safe-area-inset-bottom)' } : undefined">
      <view class="emoji-toolbar">
        <slot name="tools" />
        <button class="emoji-toolbar-button" :class="{ 'composer-canvas-emoji-tool': postCanvas }" :size="postCanvas ? 'default' : 'mini'" :disabled="disabled || submitting || !active" :aria-label="open ? '返回键盘' : '选择表情'" @touchstart="captureSelection" @tap="toggle">
          <text v-if="postCanvas" class="composer-canvas-emoji-symbol" aria-hidden="true">{{ open ? '⌨' : '☺' }}</text>
          <text>{{ open ? '键盘' : '表情' }}</text>
        </button>
        <text v-if="!postCanvas && (external || count > limit * .9)" class="composer-count" :class="over ? 'error' : 'muted'">{{ count }}/{{ limit }}</text>
        <button v-if="mode !== 'plain'" class="emoji-toolbar-button primary composer-submit" :form-type="mode === 'post' ? 'submit' : undefined" :disabled="disabled || submitDisabled || submitting || (!allowEmptySubmit && !draft.trim()) || over" :loading="submitting" @tap="mode === 'comment' && submit()">{{ submitting ? (postCanvas ? `${submitLabel}中` : '发送中…') : submitLabel }}</button>
      </view>
      <text v-if="postCanvas && count > limit * .9" class="composer-canvas-count" :class="over ? 'error' : 'muted'">{{ count }}/{{ limit }}</text>
      <text v-if="over || error" class="error">{{ over ? `最多 ${limit} 字，请删减后提交` : error }}</text>
      <scroll-view v-if="open" scroll-y class="emoji-panel" :style="external ? { height: `${emojiPanelHeight ?? 220}px`, maxHeight: 'none' } : undefined">
        <view class="emoji-grid"><button v-for="item in platformEmoji" :key="item.id" class="emoji-cell" :aria-label="item.label" :disabled="disabled" @tap="insert(item.unicode)"><EmojiText :text="item.unicode" /></button></view>
        <text class="muted emoji-credits">Twemoji · CC BY 4.0 / Emojibase · MIT</text>
      </scroll-view>
    </view>
  </form>
</template>
<style scoped>
.emoji-credits { display: block; font-size: 20rpx; margin-top: 8rpx; }
.platform-emoji-editor { min-width: 0; }
.emoji-input { width: 100%; height: 180rpx; box-sizing: border-box; margin: 12rpx 0; line-height: 1.6; }
.composer-post .emoji-input { height: 420rpx; }
.composer-canvas { display: flex; flex-direction: column; box-sizing: border-box; min-height: 100vh; padding: 20px 16px 100px; }
.composer-canvas .emoji-input { height: auto; min-height: 224px; margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; font-size: 16px; line-height: 1.8; }
.composer-canvas-space { flex: 1 0 0; }
.composer-canvas-panel-space { flex: none; }
.composer-canvas .emoji-toolbar { min-height: 56px; gap: 4px; }
.composer-canvas .emoji-toolbar .emoji-toolbar-button { min-height: 44px; }
.composer-canvas .emoji-toolbar .composer-canvas-emoji-tool { flex-direction: column; gap: 3px; min-width: 44px; min-height: 48px; padding: 3px 4px; border: 0; border-radius: 8px; background: transparent; color: #696a7d; font-size: 11px; line-height: 16px; }
.composer-canvas-emoji-tool[disabled] { opacity: .45; }
.composer-canvas-emoji-symbol { display: block; height: 20px; font-size: 21px; line-height: 20px; }
.composer-canvas .composer-submit { min-height: 44px; min-width: 76px; padding: 0 12px; font-size: 14px; }
.composer-canvas-count { display: block; text-align: right; padding-bottom: 6px; font-size: 12px; }
.composer-comment .emoji-input { height: 160rpx; border: 0; border-radius: 24rpx; background: #f5f6f8; padding: 20rpx; }
.composer-controls { background: #fff; }
.composer-controls-fixed { position: fixed; left: 0; right: 0; z-index: 50; padding: 0 24rpx; box-shadow: 0 -1px 0 #eef0f3; }
.emoji-toolbar { display: flex; align-items: center; gap: 12rpx; min-height: 104rpx; font-size: 24rpx; }
.emoji-toolbar .emoji-toolbar-button { margin: 0; min-width: 48px; min-height: var(--linjian-button-height); display: flex; align-items: center; justify-content: center; }
.emoji-toolbar .composer-submit { margin-left: auto; padding: 0 32rpx; border-radius: 40rpx; }
.composer-count { margin-left: auto; }
.emoji-panel, .composer-canvas-panel-space { height: 440rpx; max-height: calc(100vh - 340rpx); }
.emoji-grid { display: grid; grid-template-columns: repeat(6, minmax(44px, 1fr)); gap: 4rpx; }
.emoji-grid .emoji-cell { min-height: 44px; min-width: 0; border: 0; padding: 0; margin: 0; width: 100%; font-size: 20px; background: #f8fafc; overflow-wrap: anywhere; line-height: 1.3; }
.emoji-grid .emoji-cell::after { border: 0; }
.composer-external .emoji-input { margin: 0 0 4px; padding: 14px; border: 1px solid #d8e5db; border-radius: 12px; background: #f6f9f5; font-size: 16px; line-height: 26px; color: #182a29; }
.composer-external .emoji-toolbar { min-height: 52px; font-size: 12px; }
.composer-external .emoji-toolbar .emoji-toolbar-button { min-height: 44px; min-width: 44px; font-size: 14px; }
.composer-external .composer-submit { min-width: 74px; padding: 0 18px; }
.composer-external .composer-count { font-size: 12px; }
</style>
