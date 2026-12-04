<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'

import ImageUploads from '../media/ImageUploads.vue'
import { uuid } from '../operations/policy'
import { feedbackApi, type FeedbackType } from './api'
import { requireSchool, schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { handlePageError, usePage } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
const props=defineProps<{serviceId?:string;serviceTitle?:string}>()
const feedbackType = ref<FeedbackType>(), submissionKey = ref(uuid())
const typeLabels = ['产品建议','bug反馈','其他建议']
const typeValues: FeedbackType[] = ['product_suggestion','bug_report','other']
const content = ref(''),
  contact = ref(''),
  submitted = ref(false),
  images = ref<string[]>([])
const uploading = ref(false)
const pending = ref(0), submitting = ref(false), submitError = ref('')
let visible = true, lifetime = 0
const { busy, error, run } = usePage()
const stop = onScopeChange(() => {
  lifetime++
  submitting.value = false
  feedbackType.value = undefined
  submissionKey.value = uuid()
  content.value = ''
  contact.value = ''
  submitted.value = false
  images.value = []
  submitError.value = ''
})
watch([content,contact,feedbackType,images], () => { submissionKey.value=uuid(); submitted.value=false; submitError.value='' }, { deep:true, flush:'sync' })
function load() {
  visible = true
  return run(async current => {
    if (!(await requireSchool()) || !current() || !visible) return
    if (props.serviceId && /^[0-9a-f-]{36}$/i.test(props.serviceId) && !content.value) content.value=`【服务反馈】${(props.serviceTitle??'').slice(0,40)}\n服务 ID：${props.serviceId}\n`
  })
}
async function submit() {
  if (submitting.value || !visible) return
  const turn = ++lifetime, scope = scopeKey()
  const current = () => turn === lifetime && visible && scope === scopeKey()
  submitted.value = false
  submitError.value = ''
  submitting.value = true
  let sent = false
  try {
    if (busy.value) throw new Error('页面正在加载，请稍后提交')
    if (uploading.value) throw new Error('图片正在上传，请稍后提交')
    if (pending.value) throw new Error(`还有 ${pending.value} 张图片未上传，请重试或移除后提交`)
    if (!feedbackType.value) throw new Error('请选择反馈类型')
    if (!content.value.trim()) throw new Error('请填写反馈内容')
    if (!contact.value.trim()) throw new Error('请填写联系方式')
    const input = {feedback_type:feedbackType.value, content:content.value, contact:contact.value, images:[...images.value], submission_key:submissionKey.value}
    if (!(await requireSchool())) {
      if (current()) throw new Error('学校或登录状态已变化，请重试')
      return
    }
    if (!current()) return
    sent = true
    const response = await feedbackApi.submit(schoolContext.id, input)
    if (!current()) return
    if (response?.submitted !== true || !/^[0-9a-f-]{36}$/i.test(response.id ?? '')) {
      throw new Error('提交结果暂未确认，请重新提交确认结果')
    }
    submissionKey.value = uuid()
    feedbackType.value = undefined
    images.value = []
    content.value = ''
    contact.value = ''
    submitted.value = true
    uni.showToast({ title: '提交成功，感谢你的反馈', icon: 'success' })
  } catch (failure) {
    if (!current()) return
    let message = handlePageError(failure)
    if (!current()) return
    if (sent && failure && typeof failure === 'object' && 'code' in failure &&
        ['network_error', 'invalid_document'].includes(String(failure.code))) {
      message = '提交结果暂未确认，请重新提交确认结果'
    }
    submitError.value = message
    uni.showToast({ title: message, icon: 'none' })
  } finally {
    if (current()) submitting.value = false
  }
}

function hide() {
  visible = false
  lifetime++
  if (submitting.value) submitError.value = '提交结果暂未确认，请返回后重新提交确认结果'
  submitting.value = false
}
onUnmounted(() => { hide(); stop() })
defineExpose({ show: load, hide })
</script>
<template>
  <view class="page">
    <text class="heading">投诉反馈</text>
    <PageStatus :busy="busy" :error="error" @retry="load" />
    <view class="card lj-control-stack">
      <picker :range="typeLabels" :disabled="busy || submitting" @change="feedbackType=typeValues[Number($event.detail.value)]"><view class="input lj-picker-field">{{ feedbackType ? typeLabels[typeValues.indexOf(feedbackType)] : '请选择反馈类型' }}</view></picker>
      <textarea
        v-model="content"
        :disabled="busy || submitting"
        class="input editor"
        maxlength="500"
        placeholder="请描述你的意见或遇到的问题"
      />
      <view class="input lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" v-model="contact" :disabled="busy || submitting" maxlength="120" placeholder="联系方式（必填）" /></view>
      <ImageUploads v-model="images" purpose="feedback_evidence" :disabled="busy || submitting" @busy="uploading = $event" @pending="pending = $event" />
      <text v-if="submitted" class="muted">提交成功，感谢你的反馈。</text>
      <text v-if="pending" class="error">还有 {{ pending }} 张图片未上传，请重试或移除后提交。</text>
      <text v-if="submitError" class="error">{{ submitError }}</text>
      <button class="primary lj-button--block lj-button--multiline" :loading="submitting" :disabled="busy || submitting || uploading || pending > 0" @tap="submit">{{ submitting ? '正在提交…' : uploading ? '图片上传中…' : submitError ? '重新提交' : '提交反馈' }}</button>
    </view>
  </view>
</template>
