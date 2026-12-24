<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { communityApi, type CommentReportReason } from '../../../../features/community/api'
import { session, restoreSession } from '../../../../features/identity/session'
import { onScopeChange, requireSchool, scopeKey } from '../../../../features/school-context/context'
import { validPostTarget } from '../../../../features/identity/return-target'
import { handlePageError } from '../../../../shared/use-page'
import { takeReportPreview } from './report-preview'
import CommentComposer from './CommentComposer.vue'
import { reportReasons, reportReason, postDescriptionLimit, postReportContent } from './report-reasons'

const props = defineProps<{ targetSchool: string; id: string; targetComment: string; targetKind: string }>()
const school = ref(''), post = ref(''), comment = ref(''), kind = ref<'post' | 'comment'>('post')
const preview = ref(''), description = ref(''), category = ref<CommentReportReason>(), error = ref('')
const busy = ref(false), ready = ref(false)
const isComment = computed(() => kind.value === 'comment')
const count = computed(() => Array.from(description.value.trim()).length)
const descriptionLimit = computed(() => isComment.value ? 500 : postDescriptionLimit(category.value))
const editorOpen = ref(false)
const fieldError = ref<'category' | 'description'>()
function selectReason(value: string) { category.value = reportReason(value)?.value; error.value = ''; fieldError.value = undefined }
function closeEditor() { editorOpen.value = false }
function invalid(field: 'category' | 'description', message: string) { fieldError.value = field; error.value = message; uni.pageScrollTo?.({ selector: `#report-${field}`, duration: 200 }) }
const native = (globalThis as { wx?: { enableAlertBeforeUnload?: (options: { message: string }) => void; disableAlertBeforeUnload?: () => void } }).wx
let active = true, generation = 0, account = '', initialScope = '', uncertain = false
const stop = onScopeChange(() => { editorOpen.value = false; generation++; ready.value = false; busy.value = false; description.value = ''; category.value = undefined; error.value = '登录或学校状态已变化，请返回后重试' })
watch([description, category], () => {
  if (description.value.trim() || category.value) native?.enableAlertBeforeUnload?.({ message: '离开后填写的内容将丢失' })
  else native?.disableAlertBeforeUnload?.()
})
onUnmounted(() => { active = false; generation++; stop(); native?.disableAlertBeforeUnload?.() })
async function show() {
  if (ready.value || uncertain) return
  school.value = props.targetSchool; post.value = props.id
  comment.value = props.targetComment
  if (props.targetKind !== 'post' && props.targetKind !== 'comment') { error.value = '举报链接无效，请返回详情'; return }
  kind.value = props.targetKind
  if (!validPostTarget(school.value, post.value) || (isComment.value && !validPostTarget(school.value, comment.value))) { error.value = '举报链接无效，请返回详情'; return }
  uni.setNavigationBarTitle({ title: isComment.value ? '举报评论' : '举报动态' })
  const turn = generation
  try {
    await restoreSession()
    if (!active || turn !== generation) return
    if (!await requireSchool(school.value) || !active || turn !== generation) return
    account = session.user?.id ?? ''; initialScope = scopeKey()
    if (!account) { error.value = '请先登录后举报'; return }
    preview.value = takeReportPreview(school.value, post.value, isComment.value ? comment.value : post.value, account)
    ready.value = true
  } catch (cause) { if (active && turn === generation) error.value = handlePageError(cause) }
}
function hide() {
  editorOpen.value = false
  if (!busy.value) return
  generation++; busy.value = false; ready.value = false; uncertain = true
  error.value = '提交结果未知，请返回后确认或谨慎重试'
}
defineExpose({ show, hide })
async function submit() {
  if (!ready.value || busy.value) return
  error.value = ''
  fieldError.value = undefined
  if (!reportReason(category.value)) { invalid('category', '请选择举报原因'); return }
  const text = description.value.trim()
  if (category.value === 'other' && !text) { invalid('description', '请填写补充说明'); return }
  if (Array.from(text).length > descriptionLimit.value) { invalid('description', `补充说明最多 ${descriptionLimit.value} 字`); return }
  if (scopeKey() !== initialScope || session.user?.id !== account) { ready.value = false; error.value = '登录或学校状态已变化，请返回后重试'; return }
  const turn = generation
  busy.value = true
  try {
    if (isComment.value && category.value) await communityApi.reportComment(school.value, comment.value, { reason_category: category.value, description: text })
    else if (category.value) await communityApi.report(school.value, post.value, postReportContent(category.value, text))
    if (!active || turn !== generation || scopeKey() !== initialScope || session.user?.id !== account) return
    ready.value = false
    description.value = ''; category.value = undefined
    native?.disableAlertBeforeUnload?.()
    try {
      await uni.navigateBack()
      uni.showToast({ title: isComment.value ? '评论举报已受理' : '已提交举报', icon: 'none' })
    } catch { error.value = '举报已受理，请手动返回详情' }
  } catch (cause) {
    if (active && turn === generation && scopeKey() === initialScope && session.user?.id === account) {
      const message = handlePageError(cause)
      error.value = /timeout|超时/i.test(message) ? '提交结果未知，请返回后确认或谨慎重试' : message
    }
  } finally { if (active && turn === generation) busy.value = false }
}
</script>

<template>
  <view class="report-page">
    <view class="report-body">
      <view class="intro">请选择最符合的原因，帮助我们了解问题。</view>
      <view class="card"><view class="eyebrow">举报对象 · {{ isComment ? '评论' : '动态' }}</view><view class="target">{{ preview || (isComment ? '评论内容' : '动态内容') }}</view></view>
      <view id="report-category" class="card"><view class="label">举报原因 <text class="required">*</text></view><view class="hint">请选择一项</view>
        <radio-group @change="selectReason($event.detail.value)">
          <label v-for="item in reportReasons" :key="item.value" class="option"><text>{{ item.label }}</text><radio :value="item.value" :checked="category === item.value" color="#356fe5" :disabled="busy || !ready" /></label>
        </radio-group>
      </view>
      <view v-if="fieldError === 'category'" class="error" role="alert">{{ error }}</view>
      <view id="report-description" class="card"><view class="label">补充说明 <text v-if="category === 'other'" class="required">*</text><text v-else class="optional">（选填）</text></view>
        <view class="hint">补充具体情况，有助于审核。</view>
        <button class="description" :disabled="busy || !ready" @tap="editorOpen = true">{{ description || '请填写具体情况…' }}</button>
        <view class="count">{{ !isComment && !category ? '请选择原因后填写' : `${count} / ${descriptionLimit}` }}</view>
        <view v-if="fieldError === 'description'" class="error" role="alert">{{ error }}</view>
      </view>
      <view v-if="error && !fieldError" class="error" role="alert">{{ error }}</view>
    </view>
    <view v-if="!editorOpen" class="footer"><button class="primary lj-button--block submit" :disabled="busy || !ready" @tap="submit">{{ busy ? '提交中…' : '提交举报' }}</button></view>
    <CommentComposer v-model="description" :open="editorOpen" :school="school" title="补充说明" placeholder="请填写具体情况…" :limit="descriptionLimit || 500" submit-label="完成" :allow-empty-submit="true" :disabled="busy || !ready" @submit="closeEditor" @close="closeEditor" />
  </view>
</template>

<style scoped>
.report-page{min-height:100vh;display:flex;flex-direction:column;background:#f5f8f7;color:#17292c;box-sizing:border-box}.report-body{flex:1;padding:20px 18px}.intro,.hint{color:#607672;line-height:1.6;font-size:13px}.intro{margin-bottom:18px}.card{background:#fff;border:1px solid #e4ece9;border-radius:14px;padding:16px;margin-bottom:14px}.eyebrow{font-size:12px;color:#728682;margin-bottom:9px}.target{font-size:14px;line-height:1.5;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.label{font-size:16px;font-weight:700}.required,.error{color:#b42318}.optional{font-weight:400;font-size:13px;color:#71817e}.hint{margin:5px 0 13px}.option{min-height:48px;border-top:1px solid #eef2f0;display:flex;align-items:center;justify-content:space-between;font-size:14px}.description{display:block;width:100%;min-height:100px;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;box-sizing:border-box;border:1px solid #dce8e4;border-radius:10px;background:#f8faf9;padding:12px;font-size:14px;line-height:1.6;color:#374151}.count{text-align:right;color:#71817e;font-size:12px;margin-top:7px}.error{font-size:13px;margin:8px 0}.footer{position:sticky;bottom:0;background:#fff;border-top:1px solid #e8efec;padding:12px 18px calc(12px + env(safe-area-inset-bottom, 0px))}.submit{min-height:44px;padding-top:5px;padding-bottom:5px;font-size:15px;font-weight:600}
</style>
