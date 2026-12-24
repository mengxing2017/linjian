<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import AppIcon from '../../shared/AppIcon.vue'
import { uploadImage } from './files'
import { mediaApi, uploadKey, type UploadPurpose } from './api'
import PrivateImage from './PrivateImage.vue'
import { schoolContext, requireSchool, scopeKey, onScopeChange } from '../school-context/context'
import { handlePageError } from '../../shared/use-page'
import { onUnmounted } from 'vue'
import { onHide } from '@dcloudio/uni-app'
import { uploadBatch } from './upload-batch'
import { createPostImagePreparation, type UploadImageItem } from './post-image'
const props = defineProps<{ modelValue: string[]; assetIds?: boolean; purpose: UploadPurpose; disabled?: boolean; beforeUpload?: () => Promise<boolean>; composer?: boolean; feedback?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string[]]; busy: [value: boolean]; pending: [value: number]; count: [value: number] }>()
const failed = ref<{ path: string; key: string; message: string }[]>([])
watch(() => failed.value.length, value => emit('pending', value), { immediate: true, flush: 'sync' })
const result = ref('')
const stage = ref('')
const preparation = createPostImagePreparation()
let lifetime = 0
let selecting = false
const pendingItems = ref<UploadImageItem[]>([])
const busy = ref(false), error = ref('')
const processing = computed(() => pendingItems.value.filter(item => !failed.value.some(failure => failure.key === item.key)))
const count = computed(() => props.modelValue.length + failed.value.length + processing.value.length)
watch(count, value => emit('count', value), { immediate: true, flush: 'sync' })
const canChoose = computed(() => !busy.value && !props.disabled && count.value < 9)
const uploadOrder = new Map<string, number>()
const assetOrder = new Map<string, number>()
let nextOrder = 0
watch(busy, value => emit('busy', value), { flush: 'sync' })
onHide(() => {
  if (selecting) return
  lifetime++
  busy.value = false
  stage.value = ''
  if (pendingItems.value.length) {
    failed.value = [...failed.value.filter(item => !pendingItems.value.some(pending => pending.key === item.key)), ...pendingItems.value.map(item => ({ ...item, message: '上传已中断，请重试' }))]
    result.value = '上传已中断，请重试未完成的图片'
  }
  pendingItems.value = []
})
function reset() {
  lifetime++
  selecting = false
  pendingItems.value = []
  uploadOrder.clear(); assetOrder.clear(); nextOrder = 0
  busy.value = false
  error.value = ''; result.value = ''; stage.value = ''
  preparation.clear()
  failed.value = []
}
const stop = onScopeChange(reset)
onUnmounted(() => { reset(); stop(); emit('busy', false); emit('pending', 0) })
async function run(action: (current: () => boolean) => Promise<void>) {
  if (busy.value || props.disabled) return
  const turn = ++lifetime, scope = scopeKey()
  const current = () => turn === lifetime && scope === scopeKey()
  busy.value = true
  error.value = ''
  try { await action(current) }
  catch (failure) {
    if (current()) {
      const message = handlePageError(failure)
      if (current()) error.value = message
    }
  } finally {
    if (current()) { busy.value = false; stage.value = ''; pendingItems.value = [] }
  }
}
function removeFailed(item: UploadImageItem) {
  preparation.release(item.key)
  failed.value = failed.value.filter(value => value.key !== item.key)
}
async function send(item: UploadImageItem, current: () => boolean, position: number) {
  const scope = scopeKey(), school = schoolContext.id
  const active = () => scope === scopeKey() && current()
  const previousKey = item.key
  try {
    stage.value = props.purpose === 'post_image' ? `正在压缩第 ${position} 张图片…` : `正在读取第 ${position} 张图片…`
    const path = props.purpose === 'post_image' ? await preparation.prepare(item, active) : item.path
    if (!active()) return false
    stage.value = `正在上传并处理第 ${position} 张图片…`
    const v = await uploadImage(school, path, props.purpose, item.key, active)
    if (scope !== scopeKey() || !current()) return false
    const value = props.assetIds ? v.id : v.url
    if (!props.modelValue.includes(value)) {
      assetOrder.set(value, uploadOrder.get(previousKey) ?? nextOrder++)
      const values = [...props.modelValue, value]
      if (props.composer) values.sort((left, right) => (assetOrder.get(left) ?? -1) - (assetOrder.get(right) ?? -1))
      emit('update:modelValue', values)
    }
    pendingItems.value = pendingItems.value.filter(pending => pending.key !== item.key && pending.key !== previousKey)
    preparation.release(item.key)
    failed.value = failed.value.filter(v => v.key !== item.key && v.key !== previousKey)
    await nextTick()
    return true
  } catch (e) {
    if (scope !== scopeKey() || !current()) return false
    const message = e instanceof Error ? e.message : '上传失败'
    failed.value = [...failed.value.filter(v => v.key !== item.key && v.key !== previousKey), { ...item, message }]
    return false
  }
}
async function batch(items: { path: string; key: string }[], current: () => boolean) {
  result.value = ''
  pendingItems.value = items
  if (props.beforeUpload && !await props.beforeUpload()) {
    if (current()) failed.value = [...failed.value.filter(item => !items.some(next => next.key === item.key)), ...items.map(item => ({ ...item, message: '图片尚未上传；完成手机号验证后请重试此图片。' }))]
    return
  }
  if (!current()) return
  let position = 0
  const summary = await uploadBatch(items, item => send(item, current, ++position), current)
  if (current()) stage.value = ''
  if (current()) result.value = summary ?? ''
}
function retry(item: { path: string; key: string }) {
  void run(current => {
    const turn = lifetime
    return batch([item], () => current() && turn === lifetime)
  })
}
function choose() {
  void run(async current => {
    const turn = lifetime
    const active = () => current() && turn === lifetime
    result.value = ''
    if (!(await requireSchool()) || !active()) return
    const scope = scopeKey(), count = 9 - props.modelValue.length - failed.value.length
    if (count <= 0) throw new Error('最多9张图片，请先移除或重试失败项')
    try {
      selecting = true
      const chosen = await uni.chooseImage({ count, sizeType: ['compressed'] })
      if (active()) selecting = false
      if (scope !== scopeKey() || !active()) return
      const paths = Array.isArray(chosen.tempFilePaths) ? chosen.tempFilePaths : [chosen.tempFilePaths]
      const items = paths.slice(0, count).map(path => ({ path, key: uploadKey() }))
      items.forEach(item => uploadOrder.set(item.key, nextOrder++))
      await batch(items, active)
    } catch (cause) {
      if (active()) selecting = false
      if (cause && typeof cause === 'object' && 'errMsg' in cause && String(cause.errMsg).includes('cancel')) return
      throw cause
    }
  })
}
function failedActions(item: UploadImageItem) {
  if (busy.value || props.disabled) return
  const scope = scopeKey(), turn = lifetime
  void uni.showActionSheet({ itemList: ['重试图片', '移除图片'] }).then(choice => {
    if (scope !== scopeKey() || turn !== lifetime || busy.value || props.disabled || !failed.value.some(value => value.key === item.key)) return
    if (choice.tapIndex === 0) retry(item)
    else if (choice.tapIndex === 1) removeFailed(item)
  }).catch(() => {})
}
defineExpose({ choose, count, canChoose })
</script>
<template>
  <template v-if="feedback">
    <view class="feedback-images">
      <view v-for="(source, index) in modelValue" :key="source" class="feedback-image">
        <PrivateImage :school="schoolContext.id" :source="assetIds ? mediaApi.source(schoolContext.id, source) : source" thumbnail crop />
        <button class="feedback-remove" :disabled="busy || disabled" :aria-label="`移除截图 ${index + 1}`" @tap.stop="emit('update:modelValue', modelValue.filter((_, n) => n !== index))">×</button>
        <button v-if="index > 0" class="feedback-move" :disabled="busy || disabled" :aria-label="`前移截图 ${index + 1}`" @tap.stop="emit('update:modelValue', [...modelValue.slice(0, index - 1), source, modelValue[index - 1]!, ...modelValue.slice(index + 1)])">前移</button>
      </view>
      <view v-for="item in processing" :key="item.key" class="feedback-image feedback-pending"><image class="feedback-pending-image" :src="item.path" mode="aspectFill" /><text class="feedback-pending-text">上传中…</text></view>
      <button v-for="item in failed" :key="item.key" class="feedback-image feedback-pending" :disabled="busy || disabled" :aria-label="`上传失败：${item.message}，点击重试或移除`" @tap="failedActions(item)"><image class="feedback-pending-image" :src="item.path" mode="aspectFill" /><text class="feedback-pending-text">上传失败<br />点击处理</text></button>
      <button v-if="count < 9" class="feedback-add" :disabled="!canChoose" aria-label="添加截图" @tap="choose"><text class="feedback-plus">＋</text><text>添加截图</text></button>
    </view>
    <text v-if="busy" class="feedback-status">{{ stage || '图片处理中…' }}</text>
    <text v-if="result" class="feedback-status">{{ result }}</text>
    <text v-if="error" class="error">{{ error }}</text>
    <text class="feedback-hint">支持 PNG/JPEG/GIF/WebP，单张最大 5 MiB；存储为不超过 1 MiB 的静态 JPEG，动图取首帧，透明背景转白。提交表单后生效。</text>
  </template>
  <view v-if="composer" class="composer-images">
    <view v-for="(source, index) in modelValue" :key="source" class="composer-image">
      <PrivateImage :school="schoolContext.id" :source="assetIds ? mediaApi.source(schoolContext.id, source) : source" thumbnail crop />
      <button class="composer-image-remove" :disabled="busy || disabled" :aria-label="`移除图片 ${index + 1}`" @tap.stop="emit('update:modelValue', modelValue.filter(value => value !== source))"><text class="composer-image-remove-text">×</text></button>
    </view>
    <view v-for="item in processing" :key="item.key" class="composer-image composer-image-pending"><image class="composer-preview-image" :src="item.path" mode="aspectFill" /><text class="composer-preview-text">处理中…</text></view>
    <button v-for="item in failed" :key="item.key" class="composer-image composer-image-failed" :disabled="busy || disabled" aria-label="处理上传失败的图片" @tap="failedActions(item)"><image class="composer-preview-image" :src="item.path" mode="aspectFill" /><text class="composer-preview-text">上传失败，点击处理</text></button>
  </view>
  <text v-if="composer && error" class="error">{{ error }}</text>
  <view v-if="!composer && !feedback" class="image-grid">
    <view v-for="(src, i) in modelValue" :key="src">
      <PrivateImage :school="schoolContext.id" :source="assetIds ? mediaApi.source(schoolContext.id, src) : src" thumbnail />
      <button size="mini" :disabled="busy || disabled" @tap="result = ''; emit('update:modelValue', modelValue.filter((_, n) => n !== i))"><AppIcon name="close" :size="28" />移除</button>
      <button v-if="i > 0" size="mini" :disabled="busy || disabled" @tap="emit('update:modelValue', [...modelValue.slice(0, i - 1), src, modelValue[i - 1]!, ...modelValue.slice(i + 1)])">前移</button>
    </view>
    <view v-for="item in failed" :key="item.key">
      <text>{{ item.message }}</text>
      <button size="mini" :disabled="busy || disabled" @tap="retry(item)">重试此图片</button>
      <button size="mini" :disabled="busy || disabled" @tap="result = ''; removeFailed(item)">移除失败项</button>
    </view>
  </view>
  <template v-if="!composer && !feedback">
  <button :disabled="!canChoose" @tap="choose"><AppIcon name="camera" />选择图片（{{ modelValue.length }}/9）</button>
  <text v-if="busy">{{ stage || '图片处理中…' }}</text>
  <text v-if="result">{{ result }}</text>
  <text v-if="error">{{ error }}</text>
  <text v-if="purpose === 'post_image'" class="muted">图片将自动压缩为单张不超过 1 MiB 的静态 JPEG；上传最大 5 MiB，动图转为静态，透明背景转为白色。上传后提交表单生效。</text>
  <text v-else-if="purpose === 'feedback_evidence'" class="muted">支持 PNG/JPEG/GIF/WebP，单张上传最大 5 MiB；上传后自动压缩存储为不超过 1 MiB 的静态 JPEG，动图取首帧，透明背景转白色。上传后提交表单生效。</text>
  <text v-else class="muted">支持 PNG/JPEG/GIF/WebP，最大 5 MiB。上传后提交表单生效。</text>
  </template>
</template>
<style scoped>
.feedback-images { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, max(88px, calc((100% - 16px) / 3))), 1fr)); gap: 8px; }
.feedback-image { position: relative; min-width: 0; aspect-ratio: 1; overflow: hidden; border-radius: 10px; background: #f2f5f2; }
.feedback-remove, .feedback-move { position: absolute; z-index: 1; top: 0; min-width: 44px; min-height: 44px; margin: 0; padding: 0; border: 0; background: #1c3028b8; color: #fff; font-size: 18px; line-height: 1; }
.feedback-remove { right: 0; }
.feedback-move { left: 0; font-size: 12px; }
.feedback-pending { display: block; width: 100%; height: auto; padding: 0; margin: 0; border: 0; }
.feedback-pending .feedback-pending-image { position: absolute; inset: 0; width: 100%; height: 100%; }
.feedback-pending .feedback-pending-text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: #24233099; color: #fff; font-size: 12px; }
.feedback-add { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; width: 100%; min-width: 44px; min-height: 44px; aspect-ratio: 1; margin: 0; padding: 0; border: 1px dashed #c8d8cc; border-radius: 10px; background: #f9fbf9; color: #72877a; font-size: 12px; line-height: 1.3; }
.feedback-plus { font-size: 27px; line-height: 1; }
.feedback-status, .feedback-hint { display: block; margin-top: 8px; font-size: 12px; line-height: 1.5; color: #7a8880; }
.composer-images { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.composer-images:empty { display: none; }
.composer-image { position: relative; min-width: 0; overflow: hidden; border-radius: 8px; }
.composer-image-remove { --remove-size: 44px; position: absolute; top: 0; right: 0; z-index: 1; display: flex; justify-content: flex-end; align-items: flex-start; width: var(--remove-size); height: var(--remove-size); min-width: var(--remove-size); min-height: var(--remove-size); margin: 0; padding: 5px; border: 0; background: transparent; }
.composer-image-remove::after, .composer-image-failed::after { border: 0; }
.composer-image-remove .composer-image-remove-text { display: flex; justify-content: center; align-items: center; width: 20px; height: 20px; border-radius: 50%; background: #242330b8; color: #fff; font-size: 18px; line-height: 20px; }
.composer-image-pending, .composer-image-failed { width: 100%; height: 0; padding: 0 0 100%; margin: 0; border: 0; background: #f3f3f7; }
.composer-image-pending .composer-preview-image, .composer-image-failed .composer-preview-image { position: absolute; inset: 0; width: 100%; height: 100%; }
.composer-image-pending .composer-preview-text, .composer-image-failed .composer-preview-text { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: #24233099; color: #fff; font-size: 12px; line-height: 1.6; white-space: pre-line; }
</style>
