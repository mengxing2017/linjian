<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { insertEmoji, platformEmoji } from '@linjian/emoji-data'
import { normalizeMessageText } from '../../../../features/direct-messages/api'
import EmojiText from '../../../../shared/emoji/EmojiText.vue'

const props = defineProps<{ modelValue: string; disabled: boolean; sending: boolean; pending: boolean; height: number }>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; keyboard: [height: number]; submit: [value: string] }>()
const expanded = ref(false), focused = ref(false), emoji = ref(false), hint = ref('')
const selectionStart = ref(-1), selectionEnd = ref(-1)
let selection = { start: 0, end: 0 }, revision = 0, capturing = false
const count = computed(() => Array.from(props.modelValue.replace(/\r\n/g, '\n').replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')).length)
function valid(value: string) { try { normalizeMessageText(value); return true } catch { return false } }
const canSend = computed(() => !props.disabled && !props.sending && !props.pending && valid(props.modelValue))
const inputHeight = computed(() => expanded.value ? Math.max(48, Math.min(102, props.height * .24)) : 44)
const emojiHeight = computed(() => Math.max(0, Math.min(220, props.height - inputHeight.value - 156)))
const cramped = computed(() => expanded.value && props.height < 148)

function collapse() {
  revision++; expanded.value = false; focused.value = false; emoji.value = false; capturing = false; hint.value = ''
  selectionStart.value = -1; selectionEnd.value = -1
  uni.hideKeyboard?.(); emit('keyboard', 0)
}
function dismiss() { if (expanded.value) collapse() }
function focus() { if (!props.disabled) { expanded.value = true; emoji.value = false; focused.value = true } }
function blur(raw: unknown) {
  const event = raw as { detail?: { cursor?: number } }
  const cursor = event.detail?.cursor
  if (!emoji.value && !capturing && typeof cursor === 'number' && cursor >= 0) selection = { start: cursor, end: cursor }
  focused.value = false
}
function input(raw: unknown) {
  const event = raw as { detail: { value: string; cursor?: number } }
  revision++; capturing = false; hint.value = ''
  const value = event.detail.value, cursor = event.detail.cursor ?? value.length
  selection = { start: cursor, end: cursor }; selectionStart.value = -1; selectionEnd.value = -1
  emit('update:modelValue', value)
}
function capture() {
  if (!focused.value || emoji.value || capturing || props.disabled) return
  capturing = true
  const turn = ++revision
  uni.getSelectedTextRange?.({ success: range => {
    if (turn === revision && capturing && !props.disabled && typeof range.start === 'number' && typeof range.end === 'number' && range.start >= 0 && range.end >= range.start) selection = { start: range.start, end: range.end }
  } })
}
async function toggleEmoji() {
  if (props.disabled) return
  if (emoji.value) {
    const turn = ++revision
    capturing = false; emoji.value = false
    selectionStart.value = selection.start; selectionEnd.value = selection.end
    await nextTick()
    if (turn === revision && expanded.value && !emoji.value && !props.disabled) focused.value = true
  } else {
    capture(); expanded.value = true; emoji.value = true; focused.value = false
    uni.hideKeyboard?.(); emit('keyboard', 0)
  }
}
function insert(symbol: string) {
  if (props.disabled || !emoji.value) return
  revision++; capturing = false
  const next = insertEmoji(props.modelValue, symbol, selection.start, selection.end, 1000)
  if (!next) { hint.value = '最多 1000 字，无法插入该表情'; return }
  hint.value = ''; selection = { start: next.cursor, end: next.cursor }
  emit('update:modelValue', next.text)
}
function keyboardChanged(event: { detail: { height: number } }) {
  if (!expanded.value || emoji.value || props.disabled || (!focused.value && event.detail.height > 0)) return
  emit('keyboard', Math.max(0, event.detail.height || 0))
}
function submit(raw: unknown) {
  const event = raw as { detail?: { value?: { content?: string } } }
  if (props.disabled || props.sending || props.pending) return
  const value = (emoji.value ? undefined : event.detail?.value?.content) ?? props.modelValue
  if (!valid(value)) return
  emit('update:modelValue', value); emit('submit', value)
}
watch(() => props.disabled, value => { if (value) collapse() })
watch(() => props.modelValue, value => { if (!value) { selection = { start: 0, end: 0 }; hint.value = '' } })
onUnmounted(collapse)
defineExpose({ dismiss })
</script>

<template>
  <form class="dm-form" @submit="submit">
    <view class="dm-composer" :class="{ 'dm-composer-expanded': expanded }">
    <view v-if="expanded" class="composer-handle" />
    <view v-if="expanded" class="composer-heading"><text>{{ cramped ? '空间不足' : '写私信' }}</text><button class="composer-close compose-tool lj-button--plain" @tap="collapse">{{ cramped ? '收起键盘' : '收起' }}</button></view>
    <view v-show="!cramped" class="compose-fields" :class="{ 'compose-fields-expanded': expanded }">
      <view class="compose-input-shell" :class="{ 'compose-input-shell-expanded': expanded }">
        <textarea name="content" class="compose-input" aria-label="私信正文" placeholder="输入私信" placeholder-class="compose-placeholder" :value="modelValue" :disabled="disabled" :focus="focused" :selection-start="selectionStart" :selection-end="selectionEnd" :style="{ height: `${inputHeight}px` }" :adjust-position="false" :hold-keyboard="true" :show-confirm-bar="false" :maxlength="-1" @focus="focus" @blur="blur" @input="input" @keyboardheightchange="keyboardChanged" />
      </view>
      <view class="compose-tools">
        <button v-if="expanded" class="lj-button--plain emoji-toggle compose-tool" :aria-label="emoji ? '返回键盘' : '选择表情'" @touchstart="capture" @tap="toggleEmoji">{{ emoji ? '⌨' : '☺' }}</button>
        <text v-if="expanded" class="compose-count" :class="{ over: count > 1000 }">{{ count }}/1000</text>
        <button class="send" :class="{ 'send-disabled': !canSend }" form-type="submit" :disabled="!canSend">{{ sending ? '发送中…' : '发送' }}</button>
      </view>
    </view>
    <text v-if="hint || count > 1000" class="compose-caption over">{{ hint || '最多 1000 字，请删减后发送' }}</text>
    <text v-if="emoji && emojiHeight < 44 && !cramped" class="compose-caption">空间不足，请扩大窗口后选择表情</text>
    <scroll-view v-if="emoji && emojiHeight >= 44" scroll-y class="emoji-panel" :style="{ height: `${emojiHeight}px` }">
      <view class="emoji-grid"><button class="emoji-item" v-for="item in platformEmoji" :key="item.id" :aria-label="item.label" @tap="insert(item.unicode)"><EmojiText :text="item.unicode" /></button></view>
      <text class="compose-caption">Twemoji · CC BY 4.0 / Emojibase · MIT</text>
    </scroll-view>
    </view>
  </form>
</template>

<style scoped>
.dm-form { display: block; width: 100%; flex: none; }
.dm-composer { box-sizing: border-box; width: 100%; padding: 8px 16px 8px; background: #fff; border-top: 1px solid #e6ece8; }
.dm-composer-expanded { padding: 0 16px 8px; border-radius: 20px 20px 0 0; box-shadow: 0 -5px 20px rgba(18,37,29,.08); }
.composer-handle { width: 30px; height: 4px; border-radius: 3px; background: #dce4df; margin: 8px auto 0; }
.composer-heading, .compose-fields, .compose-tools, .compose-caption { display: flex; align-items: center; gap: 8px; }
.composer-heading, .compose-caption { justify-content: space-between; }
.composer-heading { min-height: 52px; font-size: 16px; font-weight: 600; }
.composer-heading .composer-close { min-width: 52px; min-height: 44px; margin: 0; padding: 0 8px; color: #72807e; font-size: 14px; }
.emoji-toggle { min-width: 44px; min-height: 44px; }
.compose-fields { align-items: flex-end; }
.compose-input-shell { flex: 1; min-width: 0; box-sizing: border-box; overflow: hidden; border: 1px solid #e1e9e3; border-radius: 12px; background: #f5f8f6; }
.compose-input { display: block; box-sizing: border-box; width: 100%; min-width: 0; padding: 10px 12px; border: 0; background: transparent; font-size: 15px; line-height: 1.5; color: #1f2937; }
.compose-placeholder { color: #95a39a; }
.compose-fields-expanded { flex-direction: column; align-items: stretch; gap: 5px; }
.compose-input-shell-expanded { flex: none; width: 100%; }
.compose-tools .compose-tool { margin: 0; }
.compose-count { margin-left: auto; font-size: 12px; color: #7a8982; }
.emoji-toggle { color: #667c71; font-size: 24px; }
.send { min-height: 44px; min-width: 64px; padding: 0 14px; border: 0; border-radius: 10px; font-size: 14px; font-weight: 600; background: var(--primary, #215c47); color: #fff; }
.send-disabled { background: #e9efeb; color: #9aa8a0; }
.compose-caption { color: #52665e; font-size: 11px; padding-top: 4px; }
.over { color: #9d332c; }
.emoji-panel { margin-top: 6px; background: #edf4ef; border-radius: 10px; }
.emoji-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(44px, 1fr)); gap: 4px; padding: 5px; }
.emoji-grid .emoji-item { min-width: 0; min-height: 44px; padding: 0; margin: 0; font-size: 20px; background: #fff; }
</style>
