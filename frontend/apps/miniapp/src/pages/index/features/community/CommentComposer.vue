<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import EmojiEditor from '../../../../shared/emoji/EmojiEditor.vue'
import { commentComposerLayout } from './comment-composer-layout'

const props = defineProps<{
  open: boolean; modelValue: string; school: string; replying?: boolean;
  disabled?: boolean; submitDisabled?: boolean; submitting?: boolean;
  placeholder: string; message?: boolean; unconfirmed?: boolean; title?: string; limit?: number; submitLabel?: string; allowEmptySubmit?: boolean;
}>()
const emit = defineEmits<{
  'update:modelValue': [value: string]; close: []; submit: [value: string]; 'keyboard-height': [height: number];
}>()
const editor = ref<InstanceType<typeof EmojiEditor>>()
const focused = ref(false), keyboardHeight = ref(0), emojiOpen = ref(false)
const baselineHeight = ref(0), viewportHeight = ref(0), safeBottom = ref(0)
let generation = 0
let scheduled: ReturnType<typeof setTimeout> | undefined
let disposed = false
let windowWidth = 0
const messageHeight = computed(() => (props.message ? props.unconfirmed ? 88 : 48 : 0) + ([...props.modelValue.trim()].length > (props.limit ?? 2000) ? 36 : 0))
const layout = computed(() => commentComposerLayout({
  baselineHeight: baselineHeight.value, viewportHeight: viewportHeight.value, keyboardHeight: keyboardHeight.value,
  safeBottom: safeBottom.value, emojiOpen: emojiOpen.value, hasContext: !!props.replying, messageHeight: messageHeight.value,
}))
function measure() {
  if (!props.open || disposed) return
  try {
    const info = uni.getWindowInfo()
    if (Number.isFinite(info.windowHeight) && info.windowHeight > 0) {
      viewportHeight.value = info.windowHeight
      if (!baselineHeight.value || (windowWidth && windowWidth !== info.windowWidth)) baselineHeight.value = info.windowHeight
      else if (!keyboardHeight.value) baselineHeight.value = Math.max(baselineHeight.value, info.windowHeight)
      windowWidth = info.windowWidth
    }
    const inset = info.safeAreaInsets?.bottom ?? info.screenHeight - (info.safeArea?.bottom ?? info.screenHeight)
    safeBottom.value = Number.isFinite(inset) ? Math.max(0, inset) : 0
  } catch { return }
}
function scheduleMeasure() {
  if (!props.open || disposed || scheduled !== undefined) return
  scheduled = setTimeout(() => { scheduled = undefined; measure() }, 0)
}
function cancelMeasure() {
  if (scheduled !== undefined) { globalThis.clearTimeout(scheduled); scheduled = undefined }
}
function keyboardChanged(height: number) {
  if (!props.open || disposed || emojiOpen.value) return
  keyboardHeight.value = Number.isFinite(height) ? Math.max(0, height) : 0
  emit('keyboard-height', keyboardHeight.value)
  scheduleMeasure()
}
function panelChanged(open: boolean) {
  if (!props.open || disposed) return
  emojiOpen.value = open
  keyboardHeight.value = 0
  emit('keyboard-height', 0)
  scheduleMeasure()
}
async function entered() {
  const turn = generation
  measure()
  await nextTick()
  if (turn === generation && props.open && !disposed && !props.disabled && !layout.value.cramped) focused.value = true
}
function close() {
  generation++
  cancelMeasure()
  focused.value = false
  editor.value?.close()
  keyboardHeight.value = 0
  emojiOpen.value = false
  emit('keyboard-height', 0)
  uni.hideKeyboard?.()
}
function requestClose() { close(); emit('close') }
function collapseKeyboard() { focused.value = false; uni.hideKeyboard?.() }
watch(() => props.open, (open, previous) => {
  if (previous !== undefined) close()
  if (open) {
    baselineHeight.value = 0
    measure()
  }
}, { immediate: true, flush: 'sync' })
watch(() => layout.value.cramped, cramped => { if (cramped) focused.value = false })
uni.onWindowResize?.(scheduleMeasure)
onUnmounted(() => { disposed = true; close(); uni.offWindowResize?.(scheduleMeasure) })
defineExpose({ close })
</script>
<template>
  <page-container :show="open" position="bottom" :round="false" :duration="0" custom-style="background: transparent; overflow: visible;" overlay-style="background: rgba(24,45,38,.15);" @afterenter="entered" @clickoverlay="requestClose" @beforeleave="requestClose">
    <view class="comment-composer-layout" :style="{ paddingBottom: `${layout.bottom}px` }">
      <view class="comment-composer" role="dialog" aria-label="评论编辑面板" :style="{ maxHeight: viewportHeight ? `${layout.available}px` : 'calc(100vh - 8px)', paddingBottom: `${10 + layout.safePadding}px` }">
        <view class="composer-handle" />
        <view class="composer-heading"><text>{{ title || (replying ? '回复评论' : '写评论') }}</text><button class="composer-close lj-button--plain" @tap="requestClose">收起</button></view>
        <view v-if="replying && (!viewportHeight || !layout.cramped)" class="composer-context"><slot name="context" /></view>
        <view v-if="viewportHeight && layout.cramped" class="composer-fallback"><text>空间不足，请收起键盘继续编辑</text><button class="lj-button--plain composer-fallback-button" @tap="collapseKeyboard">收起键盘</button></view>
        <EmojiEditor ref="editor" v-show="!viewportHeight || !layout.cramped" :model-value="modelValue" mode="comment" layout="external" :input-max-height="viewportHeight ? layout.inputMaxHeight : 158" :emoji-panel-height="viewportHeight ? layout.emojiHeight : 220" :active="open" :school="school" :limit="limit ?? 2000" :submit-label="submitLabel" :allow-empty-submit="allowEmptySubmit" :focus="focused" :disabled="disabled" :submit-disabled="submitDisabled" :submitting="submitting" :placeholder="placeholder" @update:model-value="emit('update:modelValue', $event)" @keyboard-height="keyboardChanged" @panel-change="panelChanged" @submit="emit('submit', $event)" @blur="focused = false">
          <template #after-input><scroll-view v-if="message" scroll-y class="composer-message" :style="{ height: unconfirmed ? '88px' : '48px' }"><slot name="message" /></scroll-view></template>
        </EmojiEditor>
      </view>
    </view>
  </page-container>
</template>
<style scoped>
.comment-composer-layout { box-sizing: border-box; }
.comment-composer { box-sizing: border-box; padding: 0 16px 10px; background: #fff; border-radius: 20px 20px 0 0; box-shadow: 0 -5px 20px rgba(18,37,29,.05); }
.composer-handle { width: 30px; height: 4px; border-radius: 3px; background: #dce4df; margin: 0 auto; position: relative; top: 8px; }
.composer-heading { display: flex; align-items: center; justify-content: space-between; min-height: 52px; font-size: 16px; font-weight: 600; }
.comment-composer .composer-close { margin: 0; padding: 0; min-width: 44px; min-height: 44px; background: transparent; font-size: 14px; color: #72807e; }
.composer-context { display: flex; align-items: center; gap: 8px; min-height: 44px; height: 44px; min-width: 0; font-size: 12px; color: #72807e; }
.composer-message { margin-top: 4px; font-size: 12px; line-height: 20px; }
.composer-fallback { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 44px; font-size: 12px; }
.composer-fallback .composer-fallback-button { min-height: 44px; min-width: 72px; font-size: 12px; }
</style>
