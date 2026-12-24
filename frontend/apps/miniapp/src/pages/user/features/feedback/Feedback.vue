<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onUnmounted, ref, watch } from 'vue'
import ImageUploads from '../../../../features/media/ImageUploads.vue'
import { uuid } from '../../../../features/operations/policy'
import { feedbackApi, type FeedbackType } from './api'
import { requireSchool, schoolContext, scopeKey, onScopeChange } from '../../../../features/school-context/context'
import { handlePageError, usePage } from '../../../../shared/use-page'
import PageStatus from '../../../../shared/PageStatus.vue'

const props = defineProps<{ serviceId?: string; serviceTitle?: string }>()
const instance = getCurrentInstance()
type Field = 'feedback_type' | 'contact' | 'content'
type State = 'editing' | 'sending' | 'failed' | 'unknown' | 'submitted'
type Input = { feedback_type: FeedbackType; contact: string; content: string; images: string[]; submission_key: string }
type Attempt = { input: Input; signature: string; scope: string; receipt: boolean }
const types: { value: FeedbackType; label: string }[] = [
  { value: 'product_suggestion', label: '产品建议' },
  { value: 'bug_report', label: '问题反馈' },
  { value: 'other', label: '其他建议' },
]
const feedbackType = ref<FeedbackType>(), contact = ref(''), content = ref(''), images = ref<string[]>([])
const state = ref<State>('editing'), fieldErrors = ref<Partial<Record<Field, string>>>({}), submitError = ref('')
const uploading = ref(false), pending = ref(0), imageCount = ref(0)
const focused = ref<'' | 'contact' | 'content'>(''), activeField = ref<'contact' | 'content'>('contact'), keyboardHeight = ref(0)
const { busy, error, run } = usePage()
const locked = computed(() => busy.value || state.value === 'sending' || state.value === 'unknown')
const count = computed(() => [...content.value.trim()].length)
const submitLabel = computed(() => state.value === 'sending' ? '正在提交…' : uploading.value ? '图片上传中…' : pending.value ? '请处理未完成截图' : state.value === 'unknown' ? '确认提交结果' : state.value === 'failed' ? '重新提交' : '提交反馈')
let attempt: Attempt | undefined
let visible = true, lifetime = 0, displayEpoch = 0, focusGeneration = 0

function clearKeyboard() {
  focusGeneration++
  focused.value = ''
  keyboardHeight.value = 0
}
function reset() {
  lifetime++
  attempt = undefined
  state.value = 'editing'
  contact.value = ''; content.value = ''; feedbackType.value = undefined; images.value = []
  fieldErrors.value = {}; submitError.value = ''
  clearKeyboard()
}
const stop = onScopeChange(reset)
watch([contact, content, feedbackType, images], () => {
  if (state.value === 'submitted' || state.value === 'failed') state.value = 'editing'
  if (state.value !== 'unknown' && state.value !== 'sending') submitError.value = ''
}, { deep: true, flush: 'sync' })
watch(contact, () => { delete fieldErrors.value.contact }, { flush: 'sync' })
watch(content, () => { delete fieldErrors.value.content }, { flush: 'sync' })
watch(feedbackType, () => { delete fieldErrors.value.feedback_type }, { flush: 'sync' })

function load() {
  visible = true
  return run(async current => {
    if (!(await requireSchool()) || !current() || !visible) return
    if (!attempt && props.serviceId && /^[0-9a-f-]{36}$/i.test(props.serviceId) && !content.value && state.value !== 'submitted') {
      content.value = `【服务反馈】${(props.serviceTitle ?? '').slice(0, 40)}\n服务 ID：${props.serviceId}\n`
    }
  })
}
async function focusField(field: 'contact' | 'content') {
  if (!visible || locked.value) return
  const generation = ++focusGeneration
  focused.value = ''
  await nextTick()
  if (generation !== focusGeneration || !visible || locked.value) return
  activeField.value = field
  focused.value = field
  scrollToField(field, generation)
}
function scrollToField(field: Field, generation = focusGeneration) {
  const scope = scopeKey(), selector = field === 'feedback_type' ? '#feedback-type-field' : `#feedback-${field}-field`
  if (typeof uni.createSelectorQuery !== 'function') return
  const query = uni.createSelectorQuery().in(instance?.proxy)
  query.select(selector).boundingClientRect()
  query.selectViewport().scrollOffset(() => {})
  query.exec(results => {
    if (!visible || generation !== focusGeneration || scope !== scopeKey() || locked.value) return
    const [fieldRect, viewport] = results as [{ top?: number } | null, { scrollTop?: number } | null]
    if (!Number.isFinite(fieldRect?.top) || !Number.isFinite(viewport?.scrollTop)) return
    void uni.pageScrollTo({ scrollTop: Math.max(0, fieldRect!.top! + viewport!.scrollTop! - 24), duration: 150 })
  })
}
function keyboardChange(event: { detail: { height: number } }) {
  if (!visible) return
  const height = Number(event.detail.height)
  keyboardHeight.value = Number.isFinite(height) ? Math.max(0, height) : 0
  if (keyboardHeight.value) void nextTick(() => scrollToField(activeField.value))
}
function chooseType(event: { detail: { value: string } }) {
  if (locked.value) return
  feedbackType.value = types.find(type => type.value === event.detail.value)?.value
}
function input(field: 'contact' | 'content', raw: unknown) {
  if (!visible || locked.value) return
  const event = raw as { detail: { value: string } }
  if (field === 'contact') contact.value = event.detail.value
  else content.value = event.detail.value
}
function success() {
  attempt = undefined
  feedbackType.value = undefined; contact.value = ''; content.value = ''; images.value = []
  fieldErrors.value = {}; submitError.value = ''
  state.value = 'submitted'
  clearKeyboard()
  uni.hideKeyboard?.()
  uni.showToast({ title: '提交成功，感谢你的反馈', icon: 'success' })
}
async function submit(raw: unknown) {
  if (!visible || state.value === 'sending' || busy.value || uploading.value || pending.value) return
  const confirming = state.value === 'unknown'
  if (state.value !== 'unknown') {
    const values = (raw as { detail?: { value?: Record<string, unknown> } }).detail?.value ?? {}
    const type = types.find(item => item.value === values.feedback_type)?.value
    const nextContact = typeof values.contact === 'string' ? values.contact : ''
    const nextContent = typeof values.content === 'string' ? values.content : ''
    feedbackType.value = type; contact.value = nextContact; content.value = nextContent
    const errors: Partial<Record<Field, string>> = {}
    if (!type) errors.feedback_type = '请选择反馈类型'
    if (!nextContact.trim()) errors.contact = '请填写一种联系方式'
    else if ([...nextContact.trim()].length > 120) errors.contact = '联系方式最多 120 字'
    if (!nextContent.trim()) errors.content = '请描述你的意见或遇到的问题'
    else if ([...nextContent.trim()].length > 500) errors.content = '反馈内容最多 500 字，请精简后提交'
    fieldErrors.value = errors
    if (Object.keys(errors).length || !type) {
      if (errors.feedback_type) { focused.value = ''; focusGeneration++; scrollToField('feedback_type') }
      else void focusField(errors.content ? 'content' : 'contact')
      return
    }
    const payload = { feedback_type: type, contact: nextContact.trim(), content: nextContent.trim(), images: [...images.value] }
    const signature = JSON.stringify(payload)
    if (!attempt || attempt.signature !== signature || attempt.scope !== scopeKey()) {
      const input = { ...payload, submission_key: uuid() }
      Object.freeze(input.images)
      Object.freeze(input)
      attempt = { input, signature, scope: scopeKey(), receipt: false }
    }
  }
  const currentAttempt = attempt
  if (!currentAttempt || currentAttempt.scope !== scopeKey()) return
  if (currentAttempt.receipt) { success(); return }
  const turn = ++lifetime, display = displayEpoch
  const same = () => turn === lifetime && attempt === currentAttempt && currentAttempt.scope === scopeKey()
  const current = () => same() && visible && display === displayEpoch
  state.value = 'sending'
  focused.value = ''; focusGeneration++
  submitError.value = ''
  let sent = false
  try {
    if (!(await requireSchool())) {
      if (same()) { state.value = confirming ? 'unknown' : 'failed'; submitError.value = '学校或登录状态已变化，请重试' }
      return
    }
    if (!current()) {
      if (same()) state.value = confirming ? 'unknown' : 'editing'
      return
    }
    sent = true
    const response = await feedbackApi.submit(schoolContext.id, { ...currentAttempt.input, images: [...currentAttempt.input.images] })
    if (!same()) return
    if (response?.submitted !== true || !/^[0-9a-f-]{36}$/i.test(response.id ?? '')) throw new Error('提交结果暂未确认')
    currentAttempt.receipt = true
    if (current()) success()
  } catch (failure) {
    if (!same()) return
    const status = failure && typeof failure === 'object' && 'status' in failure ? Number(failure.status) : 0
    const code = failure && typeof failure === 'object' && 'code' in failure ? String(failure.code) : ''
    const unknown = confirming || (sent && (!(status >= 400 && status < 500) || status === 408 || ['invalid_document', 'timeout', 'network_error'].includes(code)))
    const message = handlePageError(failure)
    if (!same()) return
    state.value = unknown ? 'unknown' : 'failed'
    submitError.value = unknown ? '提交结果暂未确认，请确认提交结果，避免重复反馈' : message
  }
}
function hide() {
  visible = false
  displayEpoch++
  clearKeyboard()
  if (state.value === 'sending') {
    state.value = 'unknown'
    submitError.value = '提交结果暂未确认，请返回后确认提交结果'
  }
}
onUnmounted(() => { hide(); lifetime++; attempt = undefined; stop() })
defineExpose({ show: load, hide })
</script>

<template>
  <view class="page feedback-page" :style="{ paddingBottom: keyboardHeight ? `${keyboardHeight + 24}px` : undefined }">
    <PageStatus :busy="busy" :error="error" @retry="load" />
    <form @submit="submit">
      <view class="card feedback-fields">
        <text class="muted"><text class="required">*</text> 为必填项，联系方式仅用于跟进本次反馈</text>
        <view id="feedback-type-field">
          <text id="feedback-type-label" class="field-label"><text class="lj-required-label">反馈类型<text class="lj-required-mark" aria-hidden="true">*</text></text></text>
          <radio-group name="feedback_type" aria-required="true" class="type-options" aria-labelledby="feedback-type-label" :aria-invalid="!!fieldErrors.feedback_type" aria-describedby="feedback-type-error" @change="chooseType">
            <label v-for="type in types" :key="type.value" class="type-option" :class="{ selected: feedbackType === type.value }">
              <radio class="type-option-radio" :value="type.value" :checked="feedbackType === type.value" :disabled="locked" />{{ type.label }}
            </label>
          </radio-group>
          <text v-if="fieldErrors.feedback_type" id="feedback-type-error" class="error">{{ fieldErrors.feedback_type }}</text>
        </view>
        <view id="feedback-content-field">
          <label for="feedback-content" class="field-label"><text class="lj-required-label">反馈内容<text class="lj-required-mark" aria-hidden="true">*</text></text></label>
          <textarea id="feedback-content" :value="content" name="content" aria-required="true" class="input feedback-editor" placeholder="请描述你的意见或遇到的问题" :maxlength="-1" :disabled="locked" :focus="focused === 'content'" :adjust-position="false" :hold-keyboard="true" :show-confirm-bar="false" :cursor-spacing="160" aria-label="反馈内容，必填" :aria-invalid="!!fieldErrors.content" aria-describedby="feedback-content-error" @input="input('content', $event)" @focus="activeField = 'content'" @keyboardheightchange="keyboardChange" />
          <text class="muted" :class="{ error: count > 500 }">{{ count }} / 500 字{{ count >= 450 ? '，请留意字数限制' : '' }}</text>
          <text v-if="fieldErrors.content" id="feedback-content-error" class="error">{{ fieldErrors.content }}</text>
        </view>
        <view id="feedback-contact-field">
          <label for="feedback-contact" class="field-label"><text class="lj-required-label">联系方式<text class="lj-required-mark" aria-hidden="true">*</text></text></label>
          <view class="input lj-field"><input id="feedback-contact" :value="contact" name="contact" aria-required="true" class="lj-field__input" placeholder-class="lj-placeholder" placeholder="邮箱 / 微信号 / 手机号，任选一种" :maxlength="-1" :disabled="locked" :focus="focused === 'contact'" confirm-type="next" :hold-keyboard="true" :adjust-position="false" :cursor-spacing="160" aria-label="联系方式，必填" :aria-invalid="!!fieldErrors.contact" aria-describedby="feedback-contact-error" @input="input('contact', $event)" @focus="activeField = 'contact'" @confirm="focusField('content')" @keyboardheightchange="keyboardChange" /></view>
          <text v-if="fieldErrors.contact" id="feedback-contact-error" class="error">{{ fieldErrors.contact }}</text>
        </view>
      </view>
      <view class="card feedback-attachments">
        <view class="attachment-heading"><text class="field-label">截图 <text class="attachment-optional">（选填）</text></text><text class="attachment-count">{{ imageCount }} / 9</text></view>
        <ImageUploads v-model="images" purpose="feedback_evidence" feedback :disabled="locked" @busy="uploading = $event" @pending="pending = $event" @count="imageCount = $event" />
        <text v-if="pending" class="error">还有 {{ pending }} 张图片未上传，请重试或移除后提交。</text>
      </view>
      <view v-show="keyboardHeight === 0" class="feedback-dock">
        <text v-if="busy" class="muted">页面正在加载，请稍后提交</text>
        <text v-if="uploading" class="muted">图片正在上传，请稍后提交</text>
        <text v-if="pending" class="error">请重试或移除未完成图片</text>
        <text v-if="submitError" class="error" role="alert">{{ submitError }}</text>
        <text v-if="state === 'unknown'" class="muted">将复用原提交标识确认；若此前未提交，本次会完成提交。内容暂时只读。</text>
        <view v-if="state === 'submitted'" class="receipt" role="status">
          <text>提交成功，感谢你的反馈。</text><button @tap="reset">再提一条</button>
        </view>
        <view v-else class="dock-actions">
          <button form-type="submit" class="primary submit-feedback" :loading="state === 'sending'" :disabled="busy || state === 'sending' || uploading || pending > 0">{{ submitLabel }}</button>
        </view>
      </view>
    </form>
  </view>
</template>

<style scoped>
.feedback-page { padding-bottom: env(safe-area-inset-bottom, 0px); }
.feedback-fields { display: flex; flex-direction: column; gap: 24rpx; }
.field-label { display: block; font-weight: 600; margin-bottom: 16rpx; }
.required { color: #b42318; margin-right: 6rpx; }
.type-options { display: flex; flex-wrap: wrap; gap: 6px; }
.type-option { display: flex; flex: 1 1 84px; min-width: 0; justify-content: center; align-items: center; min-height: 44px; padding: 4px; box-sizing: border-box; border: 1px solid #dbe5f4; border-radius: 8px; font-size: 12px; overflow-wrap: anywhere; }
.type-option.selected { border-color: var(--primary); }
.type-option .type-option-radio { width: 20px; flex: none; transform: scale(.7); }
.feedback-editor { box-sizing: border-box; width: 100%; height: 240rpx; min-height: 120px; }
.feedback-attachments { display: flex; flex-direction: column; gap: 10px; }
.attachment-heading { display: flex; justify-content: space-between; align-items: center; }
.attachment-heading .field-label { margin: 0; }
.attachment-optional, .attachment-count { color: #89988e; font-size: 12px; font-weight: 400; }
.feedback-dock { background: #fff; border-top: 1px solid #dbe5f4; padding: 12px; display: flex; flex-direction: column; gap: 8px; overflow-wrap: anywhere; }
.dock-actions, .receipt { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.submit-feedback { flex: 1; min-height: 44px; padding-top: 5px; padding-bottom: 5px; }
.error { display: block; }
</style>
