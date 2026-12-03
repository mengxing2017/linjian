<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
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
const props = defineProps<{ modelValue: string[]; assetIds?: boolean; purpose: UploadPurpose; disabled?: boolean; beforeUpload?: () => Promise<boolean> }>()
const emit = defineEmits<{ 'update:modelValue': [value: string[]]; busy: [value: boolean]; pending: [value: number] }>()
const failed = ref<{ path: string; key: string; message: string }[]>([])
watch(() => failed.value.length, value => emit('pending', value), { immediate: true, flush: 'sync' })
const result = ref('')
const stage = ref('')
const preparation = createPostImagePreparation()
let lifetime = 0
let selecting = false
let pendingItems: UploadImageItem[] = []
const busy = ref(false), error = ref('')
watch(busy, value => emit('busy', value), { flush: 'sync' })
onHide(() => {
  if (selecting) return
  lifetime++
  busy.value = false
  stage.value = ''
  if (pendingItems.length) {
    failed.value = [...failed.value.filter(item => !pendingItems.some(pending => pending.key === item.key)), ...pendingItems.map(item => ({ ...item, message: '上传已中断，请重试' }))]
    result.value = '上传已中断，请重试未完成的图片'
  }
  pendingItems = []
})
function reset() {
  lifetime++
  selecting = false
  pendingItems = []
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
    if (current()) { busy.value = false; stage.value = ''; pendingItems = [] }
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
    if (!props.modelValue.includes(value)) emit('update:modelValue', [...props.modelValue, value])
    pendingItems = pendingItems.filter(pending => pending.key !== item.key && pending.key !== previousKey)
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
  pendingItems = items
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
      await batch(paths.map(path => ({ path, key: uploadKey() })), active)
    } catch (cause) {
      if (active()) selecting = false
      if (cause && typeof cause === 'object' && 'errMsg' in cause && String(cause.errMsg).includes('cancel')) return
      throw cause
    }
  })
}
</script>
<template>
  <view class="image-grid">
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
  <button :disabled="busy || disabled || modelValue.length + failed.length >= 9" @tap="choose"><AppIcon name="camera" />选择图片（{{ modelValue.length }}/9）</button>
  <text v-if="busy">{{ stage || '图片处理中…' }}</text>
  <text v-if="result">{{ result }}</text>
  <text v-if="error">{{ error }}</text>
  <text v-if="purpose === 'post_image'" class="muted">图片将自动压缩为单张不超过 1 MiB 的静态 JPEG；上传最大 5 MiB，动图转为静态，透明背景转为白色。上传后提交表单生效。</text>
  <text v-else-if="purpose === 'feedback_evidence'" class="muted">支持 PNG/JPEG/GIF/WebP，单张上传最大 5 MiB；上传后自动压缩存储为不超过 1 MiB 的静态 JPEG，动图取首帧，透明背景转白色。上传后提交表单生效。</text>
  <text v-else class="muted">支持 PNG/JPEG/GIF/WebP，最大 5 MiB。上传后提交表单生效。</text>
</template>
