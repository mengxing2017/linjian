<script setup lang="ts">
import SearchControls from '../../../../shared/SearchControls.vue'
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { schoolChangesApi, type SchoolChangeDocument, type SchoolChangePolicy, type SchoolChangeRequest } from './api'
import { createSubmissionKeys } from './submission'
import { session, restoreSession, login } from '../../../../features/identity/session'
import { schoolsApi } from '../../../../features/school-context/api'
import { schoolDirectoryDisplay, type SchoolChoice } from '../../../../features/school-context/school-directory-display'
import { displayDenied } from '../../../../shared/display-snapshots'
import { miniappUserApi } from '../../../../features/miniapp-users/api'
import { credentials } from '../../../../app/credentials'
import { confirm, usePage } from '../../../../shared/use-page'
import PageStatus from '../../../../shared/PageStatus.vue'
import { acceptDocumentUpload } from './document-upload'
import { readLocalFile, writeLocalFile } from '../../../../shared/local-files'
import { formatBusinessDateTime } from '../shared/business-date'

const policy = shallowRef<SchoolChangePolicy>()
const request = shallowRef<SchoolChangeRequest | null>(null)
const schools = shallowRef<SchoolChoice[]>([])
const search = ref(''), page = ref(1), more = ref(false), target = ref('')
const currentSchoolName = ref('')
const studentName = ref(''), studentNumber = ref(''), reason = ref(''), consent = ref(false)
const relationship = ref<'enrolled' | 'new_student' | ''>('')
const documents = shallowRef<Array<SchoolChangeDocument & { size_bytes: number }>>([])
const previews = ref<Record<string, string>>({})
const uploadResult = ref('')
const submissionResult = ref(''), uncertain = ref(false)
const temporary = new Set<string>()
let submissionKey = createSubmissionKeys()
let visible = true, lifetime = 0
let appliedSearch = '', directoryAt = 0
let previewing = false
const processed = '申请已处理，请前往消息－系统查看'
function clearFiles() {
  for (const path of temporary) uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} })
  temporary.clear()
  previews.value = {}
}
function clear() {
  submissionResult.value = ''
  uncertain.value = false
  uploadResult.value = ''
  clearFiles()
  policy.value = undefined
  request.value = null
  schools.value = []
  appliedSearch = ''; directoryAt = 0; page.value = 1; more.value = false
  currentSchoolName.value = ''
  documents.value = []
  target.value = studentName.value = studentNumber.value = reason.value = ''
  consent.value = false
  relationship.value = ''
  submissionKey = createSubmissionKeys()
}
const { busy, error, run } = usePage(clear)
watch([target, studentName, studentNumber, reason, relationship, consent, documents], () => { submissionResult.value = '' }, { flush: 'sync' })
const canApply = computed(() => !!session.user?.bound_school_id && !!policy.value && request.value?.status !== 'pending')
async function load() {
  visible = true
  previewing = false
  await run(async current => {
    await restoreSession()
    if (!session.user) return
    const [nextPolicy, nextRequest, profile] = await Promise.all([schoolChangesApi.policy(), schoolChangesApi.current(), miniappUserApi.profile()])
    if (current()) { policy.value = nextPolicy; request.value = nextRequest; uncertain.value = false; currentSchoolName.value = profile.school_name || '尚未绑定学校' }
  })
}
async function signIn() {
  try { await login(); await load() } catch (failure) { error.value = failure instanceof Error ? failure.message : '登录失败' }
}
function findSchools(reset = true, force = false) {
  void run(async current => {
    const turn = lifetime, revision = credentials.revision, account = session.user?.id ?? '', bound = session.user?.bound_school_id ?? ''
    if (!account) return
    const live = () => current() && visible && turn === lifetime && revision === credentials.revision
      && account === session.user?.id && bound === (session.user?.bound_school_id ?? '')
    const query = reset ? search.value.trim() : appliedSearch
    const snapshot = schoolDirectoryDisplay(account, bound, query)
    const stale = Date.now() - directoryAt >= 30 * 60_000 || Date.now() < directoryAt
    const first = reset || stale
    const cached = snapshot.read()
    function apply(items: SchoolChoice[], hasMore: boolean, next: number) {
      const previous = next === 1 ? [] : schools.value
      schools.value = [...new Map([...previous, ...items.filter(school => school.id !== bound)].map(school => [school.id, school])).values()]
      page.value = next; more.value = hasMore
    }
    if (reset) {
      appliedSearch = query; directoryAt = cached?.savedAt ?? 0
      apply(cached?.value.items ?? [], cached?.value.more ?? false, 1)
      if (!force && cached && Date.now() - cached.savedAt < 30 * 60_000) return
    } else if (first && !cached) apply([], false, 1)
    const next = first ? 1 : page.value + 1
    try {
      const result = await schoolsApi.directory({ search: query, page: next })
      if (!live()) return
      const items = result.items.map(({ id, name }) => ({ id, name })), hasMore = !!result.page?.has_more
      if (first) { snapshot.write(items, hasMore); directoryAt = Date.now() }
      apply(items, hasMore, next)
    } catch (cause) {
      if (!live()) return
      if (displayDenied(cause)) { snapshot.clear(); apply([], false, 1); target.value = '' }
      if (!cached || displayDenied(cause)) throw cause
    }
  })
}

function upload() {
  void run(async current => {
    uploadResult.value = ''
    const turn = lifetime
    if (!policy.value || documents.value.length >= policy.value.max_documents) throw new Error('材料数量已达上限')
    const chosen = await uni.chooseImage({ count: 1 })
    const path = chosen.tempFilePaths[0]
    if (!path) return
    if (!current() || !visible || turn !== lifetime) { uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} }); return }
    temporary.add(path)
    const bytes = await readLocalFile(path)
    if (!current() || !visible || turn !== lifetime) return
    if (bytes.byteLength > policy.value.max_file_bytes) throw new Error('材料超过单张大小限制')
    const result = await schoolChangesApi.upload(bytes)
    if (current() && visible && turn === lifetime) {
      const accepted = acceptDocumentUpload(documents.value, result, policy.value.max_total_bytes)
      documents.value = accepted.documents
      previews.value = { ...previews.value, [result.id]: path }
      uploadResult.value = accepted.message
    }
  })
}
function submit() {
  void run(async current => {
    if (uncertain.value) throw new Error('提交结果待确认，请先刷新申请状态')
    submissionResult.value = ''
    const turn = lifetime
    if (!canApply.value || !policy.value || !consent.value) throw new Error('请阅读并确认处理告知')
    if (!target.value || !studentName.value.trim() || !reason.value.trim() || !documents.value.length) throw new Error('请填写目标学校、姓名、原因并上传证明')
    if (policy.value.student_number_required && !studentNumber.value.trim()) throw new Error('请填写学生编号')
    const studentRelationship = relationship.value
    if (!studentRelationship) throw new Error('请选择目标学校学生关系，仅受理在读或新生')
    const payload = { to_school_id: target.value, student_relationship: studentRelationship, declared_student_name: studentName.value.trim(), declared_student_number: studentNumber.value.trim() || null,
      reason: reason.value.trim(), document_ids: documents.value.map(document => document.id).sort(), consent_version: policy.value.version! }
    let result: SchoolChangeRequest
    try { result = await schoolChangesApi.submit({ ...payload, submission_key: submissionKey(payload) }) }
    catch (failure) {
      if (!current() || !visible || turn !== lifetime) return
      const status = failure && typeof failure === 'object' && 'status' in failure ? Number(failure.status) : 0
      if (failure && typeof failure === 'object' && 'code' in failure && failure.code === 'school_change_target_unavailable') {
        const unavailable = target.value
        target.value = ''; schools.value = schools.value.filter(item => item.id !== unavailable)
        schoolDirectoryDisplay(session.user?.id ?? '', session.user?.bound_school_id ?? '', appliedSearch).clear()
        throw new Error('目标学校暂不可用，请重新选择')
      }
      if (!status || status >= 500) {
        uncertain.value = true
        throw new Error('提交结果待确认，请刷新申请状态，不要重复提交')
      }
      throw failure
    }
    if (current() && visible && turn === lifetime) {
      request.value = result; documents.value = []; uploadResult.value = ''; studentName.value = studentNumber.value = reason.value = relationship.value = ''; consent.value = false; clearFiles()
      submissionResult.value = result.status === 'pending' ? '申请已提交，审核结果将在消息－系统中通知' : processed
      uni.showToast({ title: submissionResult.value, icon: 'none' })
    }
  })
}
function cancel() {
  void run(async current => {
    const turn = lifetime
    if (!request.value || !(await confirm('确认撤回待审申请？'))) return
    if (!current() || !visible || turn !== lifetime) return
    const result = await schoolChangesApi.cancel(request.value)
    if (current() && visible && turn === lifetime) {
      request.value = result
      submissionResult.value = result.status === 'cancelled' ? '申请已撤回' : processed
      uni.showToast({ title: submissionResult.value, icon: 'none' })
    }
  })
}
function preview(id: string) {
  void run(async current => {
    const turn = lifetime
    const revision = credentials.revision
    const bytes = await schoolChangesApi.document(id)
    if (!current() || !visible || turn !== lifetime || revision !== credentials.revision) return
    const path = `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/linjian-school-document-${id}-${Date.now()}.png`
    await writeLocalFile(path, bytes)
    temporary.add(path)
    if (!current() || !visible || turn !== lifetime) { clearFiles(); return }
    previewing = true
    try { await uni.previewImage({ urls: [path] }) }
    catch (failure) { previewing = false; if (!visible) clearFiles(); throw failure }
  })
}
async function previewUpload(id: string) {
  const path = previews.value[id]
  if (!path || !visible) return
  previewing = true
  try { await uni.previewImage({ urls: [path], current: path }) }
  catch { previewing = false; if (!visible) clearFiles(); uni.showToast({ title: '材料预览失败，请重试', icon: 'none' }) }
}
function hide() { visible = false; lifetime++; uploadResult.value = ''; submissionResult.value = ''; if (!previewing) clearFiles() }
onUnmounted(() => { previewing = false; hide() })
defineExpose({ show: load, refresh: async () => { await load(); if (canApply.value) findSchools(true, true) }, hide })
</script>
<template>
  <view class="page">
    <text class="muted">只变更学校归属，不搬迁历史内容；核验的是您与目标学校的学生关系。</text>
    <button v-if="!session.user" :disabled="busy" @tap="signIn">微信登录并申请</button>
    <PageStatus :busy="busy" :error="error" @retry="load" />
    <view v-if="submissionResult" class="card lj-control-stack" role="status"><text>{{ submissionResult }}</text></view>
    <button v-if="uncertain" :disabled="busy" @tap="load">刷新申请状态</button>
    <view v-if="request?.status === 'pending'" class="card lj-control-stack">
      <text class="heading">审核中</text>
      <text>{{ request.from_school_name }} → {{ request.to_school_name }}</text>
      <text class="muted">提交（北京时间）：{{ formatBusinessDateTime(request.submitted_at) }}</text>
      <text>审核截止（北京时间）：{{ formatBusinessDateTime(request.review_due_at) }}；逾期未完成审核将自动驳回。</text>
      <text>声明学生关系：{{ request.student_relationship === 'enrolled' ? '在读' : request.student_relationship === 'new_student' ? '新生' : '旧申请未声明' }}</text>
      <button class="lj-button--multiline" v-for="document in request.documents" :key="document.id" :disabled="busy || !document.available" @tap="preview(document.id)">
        {{ document.available ? '查看本人证明材料' : '材料已不可用' }}
      </button>
      <button v-if="request.status === 'pending'" :disabled="busy" @tap="cancel">撤回申请</button>
    </view>
    <text v-if="session.user && !session.user.bound_school_id">尚未绑定学校，请先完成首次入驻。</text>
    <view v-if="canApply && policy" class="card lj-control-stack">
      <text>当前归属：{{ currentSchoolName }}</text>
      <text>仅受理目标学校在读学生、新生；其他学生关系不予受理。审核期限 {{ policy.review_working_days }} 个工作日，提交次日起按北京时间计算，超期自动驳回。</text>
      <view><text class="lj-required-label">学生关系<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <button class="lj-button--multiline" :disabled="busy" @tap="relationship = 'enrolled'">{{ relationship === 'enrolled' ? '✓ ' : '' }}在读</button>
      <button class="lj-button--multiline" :disabled="busy" @tap="relationship = 'new_student'">{{ relationship === 'new_student' ? '✓ ' : '' }}新生</button>
      <view><text class="lj-required-label">目标学校<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <SearchControls v-model="search" placeholder="搜索目标学校" :disabled="busy" search-label="查询正常学校目录" @submit="findSchools()" />
      <text v-if="!schools.length">请搜索目标学校；若目录中没有该学校，请联系平台。</text>
      <button class="lj-choice" v-for="school in schools" :key="school.id" :disabled="busy" @tap="target = school.id">{{ target === school.id ? '✓ ' : '' }}{{ school.name }}</button>
      <button v-if="more" :disabled="busy" @tap="findSchools(false)">加载更多</button>
      <view><text class="lj-required-label">姓名<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <view class="input lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" v-model="studentName" aria-label="姓名" aria-required="true" maxlength="100" placeholder="证明材料中的姓名" /></view>
      <view><text class="lj-required-label">学生编号<text v-if="policy.student_number_required" class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <view class="input lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" v-model="studentNumber" aria-label="学生编号" :aria-required="policy.student_number_required" maxlength="100" :placeholder="policy.student_number_required ? '学生编号（必填）' : '学生编号（按材料需要填写）'" /></view>
      <view><text class="lj-required-label">申请原因<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <textarea v-model="reason" aria-label="申请原因" aria-required="true" class="input" maxlength="500" placeholder="选错学校、转学、升学等原因；勿填写无关个人信息" />
      <view><text class="lj-required-label">证明材料<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <text>材料仅用于本次审核，审核通过后自动删除。请提供能证明目标学校在读或新生关系的材料，具体要求见处理告知，可遮盖无关信息。格式 JPEG/PNG/WebP，单张 {{ Math.floor(policy.max_file_bytes / 1024) }} KiB，最多 {{ policy.max_documents }} 张。</text>
      <view v-for="document in documents" :key="document.id">
        <image v-if="previews[document.id]" :src="previews[document.id]" mode="aspectFit" style="width: 200rpx; height: 200rpx" aria-label="查看完整证明材料" @tap="previewUpload(document.id)" />
        <button :disabled="busy" @tap="documents = documents.filter(item => item.id !== document.id); uploadResult = ''">移除此材料</button>
      </view>
      <button :disabled="busy || documents.length >= policy.max_documents" @tap="upload">上传证明</button>
      <text v-if="uploadResult">{{ uploadResult }}</text>
      <text>{{ policy.notice }}</text>
      <view><text class="lj-required-label">处理告知确认<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <button class="lj-button--multiline" :disabled="busy" @tap="consent = !consent">{{ consent ? '✓ 已阅读并确认' : '阅读后点击确认处理告知' }}</button>
      <button class="primary lj-button--block" :disabled="busy || !consent" @tap="submit">提交换校申请</button>
    </view>
    <text v-if="request && request.status !== 'pending' && request.status !== 'cancelled'" class="muted">{{ processed }}</text>
    <button v-if="request?.status === 'pending'" :disabled="busy" @tap="load">刷新申请进度</button>
  </view>
</template>
