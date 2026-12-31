<script setup lang="ts">
import SearchControls from '../../../../shared/SearchControls.vue'
import ImagePreview from '../../../../features/operations/ImagePreview.vue'
import { computed, getCurrentInstance, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { schoolChangesApi, type SchoolChangeDocument, type SchoolChangePolicy, type SchoolChangeRequest, type SchoolChangeSubmission } from './api'
import { createSubmissionKeys } from './submission'
import { keyboardViewport, materialError, validateDraft, type Draft, type Field, type FieldErrors } from './form'
import { session, restoreSession, login } from '../../../../features/identity/session'
import { schoolsApi } from '../../../../features/school-context/api'
import { schoolDirectoryDisplay, type SchoolChoice } from '../school-context/school-directory-display'
import { displayDenied } from '../../../../shared/display-snapshots'
import { miniappUserApi } from '../../../../features/miniapp-users/api'
import { credentials } from '../../../../app/credentials'
import { confirm, handlePageError, usePage } from '../../../../shared/use-page'
import PageStatus from '../../../../shared/PageStatus.vue'
import { acceptDocumentUpload } from './document-upload'
import { readLocalFile, writeLocalFile } from '../../../../shared/local-files'
import { discardMaterials, materialGroup, materialPath } from '../../../../shared/material-cache'
import { formatBusinessDateTime } from '../shared/business-date'

const policy = shallowRef<SchoolChangePolicy>()
const request = shallowRef<SchoolChangeRequest | null>(null)
const schools = shallowRef<SchoolChoice[]>([])
const search = ref(''), page = ref(1), more = ref(false), target = shallowRef<SchoolChoice>()
const currentSchoolName = ref('')
const studentName = ref(''), studentNumber = ref(''), reason = ref('')
const consentVersion = ref(''), readVersion = ref('')
const relationship = ref<'enrolled' | 'new_student' | ''>('')
const documents = shallowRef<Array<SchoolChangeDocument & { size_bytes: number }>>([])
const previews = ref<Record<string, string>>({})
const uploadResult = ref(''), uploadError = ref(''), replaceDocuments = ref(false)
const submissionResult = ref(''), actionError = ref(''), fieldErrors = ref<FieldErrors>({})
const panel = ref<'directory' | 'notice' | ''>('')
const directoryState = ref<'idle' | 'loading' | 'ready' | 'error'>('idle')
const reading = ref(false), ready = ref(false), sending = ref(false), uploading = ref(false)
const attempt = shallowRef<{ payload: SchoolChangeSubmission; previous?: string }>()
const checked = ref(false)
const temporary = new Set<string>()
let submissionKey = createSubmissionKeys()
let visible = true, lifetime = 0, scopeEpoch = 0, readTurn = 0
let appliedSearch = '', directoryAt = 0
const unavailableSchools = new Set<string>()
let previewing = false
const protectedPreview = shallowRef<{ document: SchoolChangeDocument; path: string; error: string }>()
let previewExpiry: ReturnType<typeof setTimeout> | undefined
let previewSequence = 0
let picker: { live: () => boolean; path?: string } | undefined
const processed = '申请已处理，请前往消息－系统查看'
const states = { pending: '审核中', approved: '审核通过', rejected: '未通过', cancelled: '已撤回', invalidated: '已失效' }
const relations = [{ value: 'enrolled', label: '在读' }, { value: 'new_student', label: '新生' }] as const
const instance = getCurrentInstance()
type InputField = 'name' | 'number' | 'reason'
const active = ref<InputField | ''>(''), focused = ref<InputField | ''>(''), inset = ref(0)
let normalHeight = 0, keyboardHeight = 0, scrollTurn = 0

function scopeGuard() {
  const epoch = scopeEpoch, revision = credentials.revision, account = session.user?.id, school = session.user?.bound_school_id
  return () => epoch === scopeEpoch && revision === credentials.revision && account === session.user?.id && school === session.user?.bound_school_id
}
function unlink(path: string) {
  temporary.delete(path)
  try { uni.getFileSystemManager().unlink({ filePath: path, fail: () => {} }) } catch { return }
}
function clearFiles() {
  for (const path of temporary) unlink(path)
  previews.value = {}
}
function resetDraft() {
  clearFiles()
  target.value = undefined
  studentName.value = studentNumber.value = reason.value = relationship.value = ''
  consentVersion.value = readVersion.value = ''
  documents.value = []
  replaceDocuments.value = false
  fieldErrors.value = {}
  uploadError.value = ''
  uploadResult.value = ''
  submissionKey = createSubmissionKeys()
}
function clear() {
  scopeEpoch++; readTurn++
  closeProtectedPreview()
  picker = undefined; previewing = false
  panel.value = ''
  resetKeyboard()
  reading.value = ready.value = sending.value = uploading.value = checked.value = false
  attempt.value = undefined
  submissionResult.value = actionError.value = ''
  resetDraft()
  policy.value = undefined
  request.value = null
  schools.value = []
  unavailableSchools.clear()
  appliedSearch = search.value = ''; directoryAt = 0; page.value = 1; more.value = false; directoryState.value = 'idle'
  currentSchoolName.value = ''
}
const { busy, error, run } = usePage(clear)
const canApply = computed(() => !!session.user?.bound_school_id && ready.value && !!policy.value && request.value?.status !== 'pending')
const locked = computed(() => busy.value || reading.value || sending.value || uploading.value || !!attempt.value)
const consent = computed(() => !!policy.value && consentVersion.value === policy.value.version)
const fileLimit = (bytes: number) => bytes < 1024 ? `${bytes} B` : bytes % (1024 ** 2) === 0 ? `${bytes / (1024 ** 2)} MB` : `${Math.floor(bytes / 1024)} KB`
function clearError(field: Field) { delete fieldErrors.value[field]; actionError.value = '' }
watch(target, () => clearError('target'), { flush: 'sync' })
watch(relationship, () => clearError('relationship'), { flush: 'sync' })
watch(studentName, () => clearError('name'), { flush: 'sync' })
watch(studentNumber, () => clearError('number'), { flush: 'sync' })
watch(reason, () => clearError('reason'), { flush: 'sync' })
watch(consentVersion, () => clearError('consent'), { flush: 'sync' })
function applyPolicy(next: SchoolChangePolicy) {
  if (policy.value && policy.value.version !== next.version) {
    consentVersion.value = readVersion.value = ''
    fieldErrors.value.consent = '处理告知已更新，请重新阅读并确认'
  }
  policy.value = next
}
function applyCurrent(next: SchoolChangeRequest | null, policyChecked: boolean) {
  const allowed = next?.status === 'pending' ? schoolChangeGroup(next) : undefined
  discardMaterials((group, id) => group.startsWith('["school-change",') && (group !== allowed || !next?.documents.some(item => item.id === id && item.available)))
  if (protectedPreview.value && (request.value?.id !== next?.id || request.value?.revision !== next?.revision || next?.status !== 'pending'
    || !next.documents.some(item => item.id === protectedPreview.value?.document.id && item.available))) closeProtectedPreview()
  request.value = next
  ready.value = true
  const pending = attempt.value
  if (!pending) return
  const matches = next && next.id !== pending.previous && next.to_school_id === pending.payload.to_school_id
    && next.consent_version === pending.payload.consent_version && next.documents.length === pending.payload.document_ids.length
    && next.documents.every(document => pending.payload.document_ids.includes(document.id))
  if (next && (next.status === 'pending' || matches)) {
    settle(next)
  } else checked.value = policyChecked
}
async function load() {
  if (sending.value) return
  const turn = ++readTurn
  reading.value = true; error.value = ''
  checked.value = false
  let live = () => turn === readTurn && visible
  try {
    await restoreSession()
    if (!live() || !session.user?.bound_school_id) return
    const scoped = scopeGuard()
    live = () => turn === readTurn && visible && scoped()
    const [current, settings] = await Promise.allSettled([schoolChangesApi.current(), schoolChangesApi.policy()])
    if (!live()) return
    if (current.status === 'fulfilled') {
      applyCurrent(current.value, settings.status === 'fulfilled')
    } else {
      error.value = handlePageError(current.reason)
    }
    if (settings.status === 'fulfilled') applyPolicy(settings.value)
    else if (!error.value && request.value?.status !== 'pending') error.value = handlePageError(settings.reason)
    void miniappUserApi.profile().then(profile => {
      if (live()) currentSchoolName.value = profile.school_name || ''
    }).catch(() => {})
  } catch (failure) {
    if (live()) error.value = handlePageError(failure)
  } finally { if (turn === readTurn) reading.value = false }
}
async function signIn() {
  try { await login(); await load() } catch (failure) { error.value = failure instanceof Error ? failure.message : '登录失败' }
}
function findSchools(reset = true, force = false) {
  void run(async current => {
    const turn = lifetime, scoped = scopeGuard(), account = session.user?.id ?? '', bound = session.user?.bound_school_id ?? ''
    if (!account) return
    const live = () => current() && visible && turn === lifetime && scoped() && panel.value === 'directory'
    const query = reset ? search.value.trim() : appliedSearch
    const snapshot = schoolDirectoryDisplay(account, bound, query)
    const stale = Date.now() - directoryAt >= 30 * 60_000 || Date.now() < directoryAt
    const first = reset || stale
    const cached = snapshot.read()
    function apply(items: SchoolChoice[], hasMore: boolean, next: number) {
      const previous = next === 1 ? [] : schools.value
      schools.value = [...new Map([...previous, ...items.filter(school => school.id !== bound && !unavailableSchools.has(school.id))].map(school => [school.id, school])).values()]
      page.value = next; more.value = hasMore
    }
    if (reset) {
      appliedSearch = query; directoryAt = cached?.savedAt ?? 0
      apply(cached?.value.items ?? [], cached?.value.more ?? false, 1)
      if (!force && cached && Date.now() >= cached.savedAt && Date.now() - cached.savedAt < 30 * 60_000) { directoryState.value = 'ready'; return }
    } else if (first && !cached) apply([], false, 1)
    const next = first ? 1 : page.value + 1
    directoryState.value = 'loading'
    try {
      const result = await schoolsApi.directory({ search: query, page: next })
      if (!live()) return
      const items = result.items.map(({ id, name }) => ({ id, name })), hasMore = !!result.page?.has_more
      if (first) { snapshot.write(items, hasMore); directoryAt = Date.now() }
      apply(items, hasMore, next)
      directoryState.value = 'ready'
    } catch (cause) {
      if (!live()) return
      if (displayDenied(cause)) { snapshot.clear(); apply([], false, 1); handlePageError(cause) }
      if (live()) directoryState.value = 'error'
    }
  })
}

async function upload() {
  if (locked.value || !policy.value || documents.value.length >= policy.value.max_documents) return
  uploadError.value = uploadResult.value = ''
  uploading.value = true
  const selection = { live: scopeGuard(), path: '' }
  picker = selection
  try {
    const path = (await uni.chooseImage({ count: 1 })).tempFilePaths[0]
    if (!selection.live() || picker !== selection) { if (path) unlink(path); return }
    if (!path) { picker = undefined; uploading.value = false; return }
    temporary.add(path)
    selection.path = path
    if (visible) await uploadSelected(selection)
  } catch (failure) {
    if (!selection.live() || picker !== selection) return
    picker = undefined; uploading.value = false
    if (!/cancel/i.test(String((failure as { errMsg?: string })?.errMsg ?? failure))) uploadError.value = '无法打开相册，请重试'
  }
}
async function uploadSelected(selection: NonNullable<typeof picker>) {
  const path = selection.path
  if (!path || picker !== selection) return
  picker = undefined
  const turn = lifetime
  const live = () => selection.live() && visible && turn === lifetime
  let accepted = false
  try {
    const bytes = await readLocalFile(path)
    if (!live() || !policy.value) return
    const limit = materialError([...documents.value.map(item => item.size_bytes), bytes.byteLength], policy.value)
    if (limit) throw new Error(limit)
    const result = await schoolChangesApi.upload(bytes)
    if (!live() || !policy.value) return
    if (!result.available) throw new Error('材料暂不可用，请重选')
    const resultLimit = materialError([...documents.value.map(item => item.size_bytes), result.size_bytes], policy.value)
    if (resultLimit) throw new Error(resultLimit)
    const next = acceptDocumentUpload(documents.value, result, policy.value.max_total_bytes)
    documents.value = next.documents
    previews.value = { ...previews.value, [result.id]: path }
    accepted = true
    if (!replaceDocuments.value) clearError('documents')
    uploadResult.value = '材料已上传'
  } catch (failure) {
    if (live()) uploadError.value = handlePageError(failure)
  } finally {
    if (!accepted && temporary.has(path)) unlink(path)
    if (live()) uploading.value = false
  }
}
function removeDocument(id: string) {
  if (locked.value) return
  const path = previews.value[id]
  if (path) unlink(path)
  delete previews.value[id]
  documents.value = documents.value.filter(item => item.id !== id)
  if (!documents.value.length) replaceDocuments.value = false
  if (!replaceDocuments.value) clearError('documents')
  uploadError.value = uploadResult.value = ''
}
function settle(next: SchoolChangeRequest) {
  request.value = next
  attempt.value = undefined; checked.value = false
  actionError.value = ''
  resetDraft()
  submissionResult.value = next.status === 'pending' ? '请在此查看进度，审核结果将通过系统消息通知' : processed
}
function submit() {
  if (locked.value || !canApply.value || !policy.value) return
  submissionResult.value = actionError.value = ''
  const draft: Draft = { to_school_id: target.value?.id ?? '', student_relationship: relationship.value, declared_student_name: studentName.value.trim(),
    declared_student_number: studentNumber.value.trim() || null, reason: reason.value.trim(), document_ids: documents.value.map(document => document.id).sort(), consent_version: consentVersion.value }
  const errors = validateDraft(draft, documents.value.map(document => document.size_bytes), policy.value)
  if (replaceDocuments.value) errors.documents = '部分材料已不可用，请移除原材料后重新上传'
  fieldErrors.value = errors
  const first = (Object.keys(errors) as Field[])[0]
  if (first) { void nextTick(() => scrollToError(first)); return }
  if (!draft.student_relationship) return
  const payload = { ...draft, student_relationship: draft.student_relationship }
  attempt.value = { payload: { ...payload, submission_key: submissionKey(payload) }, previous: request.value?.id }
  void send()
}
async function send(retry = false) {
  const started = attempt.value
  if (!started || sending.value || reading.value || !visible) return
  const live = scopeGuard(), turn = lifetime
  sending.value = true; checked.value = false; actionError.value = ''
  let reconcile = false
  try {
    const next = await schoolChangesApi.submit(started.payload)
    if (!live()) return
    if (!visible || turn !== lifetime) reconcile = true
    else settle(next)
  } catch (failure) {
    if (!live()) return
    const detail = failure as { status?: number; code?: string } | null
    const status = Number(detail?.status ?? 0), code = detail?.code
    if (!visible || turn !== lifetime || !status || (status >= 200 && status < 300) || status >= 500 || code === 'invalid_document' || code === 'school_change_pending') {
      reconcile = true
    } else if (retry) {
      actionError.value = status === 429 ? '操作过于频繁，请稍后再核对' : '重试未能确认原申请结果，请核对申请状态'
      reconcile = status === 400 || status === 422
    } else {
      attempt.value = undefined
      if (code === 'school_change_target_unavailable') {
        target.value = undefined
        unavailableSchools.add(started.payload.to_school_id)
        schools.value = schools.value.filter(item => item.id !== started.payload.to_school_id)
        schoolDirectoryDisplay(session.user?.id ?? '', session.user?.bound_school_id ?? '', appliedSearch).clear()
        directoryAt = 0
        fieldErrors.value.target = '目标学校暂不可用，请重新选择'
        void nextTick(() => scrollToError('target'))
      } else if (code === 'school_change_document_unavailable') {
        replaceDocuments.value = true
        fieldErrors.value.documents = '部分材料已不可用，请移除原材料后重新上传'
        void nextTick(() => scrollToError('documents'))
      } else {
        actionError.value = status === 429 ? '操作过于频繁，请稍后再试' : handlePageError(failure)
        if (status === 400 || status === 422) reconcile = true
      }
    }
  } finally {
    if (live()) {
      sending.value = false
      if (visible && reconcile) await load()
    }
  }
}
function retrySubmission() {
  if (checked.value && attempt.value?.payload.consent_version === policy.value?.version) void send(true)
}
function cancel() {
  void run(async current => {
    const turn = lifetime, live = scopeGuard(), pending = request.value
    if (pending?.status !== 'pending' || !(await confirm('确认撤回待审申请？'))) return
    if (!current() || !live() || !visible || turn !== lifetime) return
    try {
      const result = await schoolChangesApi.cancel(pending)
      if (current() && live() && visible && turn === lifetime) {
        applyCurrent(result, false)
        submissionResult.value = result.status === 'cancelled' ? '申请已撤回' : processed
      }
    } catch (failure) {
      if (current() && live() && visible) actionError.value = handlePageError(failure)
      if (current() && live() && visible) await load()
    } finally {
      if (current() && live() && visible && turn !== lifetime) await load()
    }
  })
}
function preview(document: SchoolChangeDocument) {
  if (!document.available) return
  if (request.value?.status === 'pending') { void previewPending(document); return }
  void run(async current => {
    const turn = lifetime, scoped = scopeGuard()
    const live = () => current() && visible && turn === lifetime && scoped()
    const local = previews.value[document.id]
    uploadError.value = actionError.value = ''
    let path = local
    try {
      if (local && await openImage(local, live)) return
      if (!live()) return
      const bytes = await schoolChangesApi.document(document.id)
      if (!live()) return
      const extension = document.mime === 'image/jpeg' ? 'jpg' : document.mime === 'image/webp' ? 'webp' : 'png'
      path = evidencePath(extension)
      await writeLocalFile(path, bytes)
      if (!live()) { unlink(path); return }
      temporary.add(path)
      if (local) unlink(local)
      previews.value = { ...previews.value, [document.id]: path }
      if (!(await openImage(path, live)) && live()) throw new Error('预览失败，请重试')
    } catch (failure) {
      if (path && path !== local && !previews.value[document.id]) unlink(path)
      if (!live()) return
      const message = handlePageError(failure)
      if (request.value?.status === 'pending') actionError.value = message
      else uploadError.value = message
    }
  })
}
function evidencePath(extension: string) {
  return `${(uni as typeof uni & { env: { USER_DATA_PATH: string } }).env.USER_DATA_PATH}/linjian-school-document-${Date.now()}-${++previewSequence}.${extension}`
}
function closeProtectedPreview() {
  globalThis.clearTimeout(previewExpiry)
  protectedPreview.value = undefined
}
function schoolChangeGroup(application: SchoolChangeRequest) {
  return materialGroup('school-change', session.user?.id, session.user?.bound_school_id, application.id, application.revision)
}
function readProof(application: SchoolChangeRequest, document: SchoolChangeDocument, background = false) {
  const extension = document.mime === 'image/jpeg' ? 'jpg' : document.mime === 'image/webp' ? 'webp' : 'png'
  return materialPath(schoolChangeGroup(application), document.id, Date.parse(application.review_due_at), extension,
    signal => background ? schoolChangesApi.document(document.id, undefined, signal, 'background') : schoolChangesApi.document(document.id, undefined, signal))
}
async function previewPending(document: SchoolChangeDocument) {
  const application = request.value
  if (application?.status !== 'pending') return
  if (protectedPreview.value?.document.id === document.id && !protectedPreview.value.error) return
  closeProtectedPreview()
  const deadline = Date.parse(application.review_due_at)
  if (Number.isFinite(deadline)) {
    if (deadline <= Date.now()) { actionError.value = '证明材料已不可查看，请刷新申请进度'; return }
    previewExpiry = setTimeout(() => {
      discardMaterials(group => group === schoolChangeGroup(application))
      closeProtectedPreview()
    }, Math.min(deadline - Date.now(), 2_147_483_647))
  }
  const scoped = scopeGuard(), turn = lifetime, frame = { document, path: '', error: '' }
  const live = () => scoped() && visible && turn === lifetime && protectedPreview.value === frame
  protectedPreview.value = frame
  try {
    const path = await readProof(application, document)
    if (!live()) return
    protectedPreview.value = { document, path, error: '' }
    const index = application.documents.findIndex(item => item.id === document.id)
    const next = application.documents.slice(index + 1).find(item => item.available)
    if (next) void readProof(application, next, true).catch(() => {})
  } catch (failure) {
    if (!live()) return
    const error = handlePageError(failure)
    if (live()) protectedPreview.value = { document, path: '', error }
  }
}
function failProtectedImage() {
  const frame = protectedPreview.value
  if (!frame?.path) return
  const application = request.value
  if (application) discardMaterials((group, id) => group === schoolChangeGroup(application) && id === frame.document.id)
  protectedPreview.value = { ...frame, path: '', error: '证明材料无法显示，请重试' }
}
async function openImage(path: string, live: () => boolean) {
  if (!live()) return false
  previewing = true
  try { await uni.previewImage({ urls: [path], current: path }); return true }
  catch { if (live()) previewing = false; return false }
}
function openDirectory() {
  panel.value = 'directory'
  if (directoryState.value === 'loading') directoryState.value = 'idle'
}
function openNotice() {
  panel.value = 'notice'
  readVersion.value = policy.value?.version ?? ''
}
function toggleConsent() {
  if (locked.value || !policy.value) return
  if (consent.value) consentVersion.value = ''
  else if (readVersion.value === policy.value.version) consentVersion.value = policy.value.version
  else { fieldErrors.value.consent = '请先查看处理告知，再勾选确认'; openNotice() }
}
function measureHeight() {
  try { return (typeof uni.getWindowInfo === 'function' ? uni.getWindowInfo() : uni.getSystemInfoSync()).windowHeight }
  catch { return 0 }
}
function resetKeyboard() {
  scrollTurn++; active.value = focused.value = ''; inset.value = keyboardHeight = 0
  normalHeight = 0
}
function focusInput(field: InputField) {
  active.value = field
  if (!keyboardHeight && !normalHeight) normalHeight = measureHeight()
  if (keyboardHeight) positionInput()
}
function updateInput(field: InputField, event: unknown) {
  if (locked.value) return
  const value = (event as { detail: { value: string } }).detail.value
  if (field === 'name') studentName.value = value
  else if (field === 'number') studentNumber.value = value
  else reason.value = value
}
function blurInput(field: InputField) {
  if (focused.value === field) focused.value = ''
  if (active.value === field) { active.value = ''; scrollTurn++ }
}
function keyboardChange(event: { detail: { height: number } }) {
  if (!visible) return
  keyboardHeight = Math.max(0, Number(event.detail.height) || 0)
  if (keyboardHeight) positionInput()
  else { inset.value = 0; scrollTurn++ }
}
function positionInput() {
  if (!active.value) return
  const field = active.value, turn = ++scrollTurn, current = measureHeight()
  const { bottom, inset: overlap } = keyboardViewport(normalHeight || current, current, keyboardHeight)
  if (bottom <= 0) return
  inset.value = overlap
  void nextTick(() => {
    if (!visible || turn !== scrollTurn || typeof uni.createSelectorQuery !== 'function') return
    const query = uni.createSelectorQuery().in(instance?.proxy)
    query.select(`#school-change-${field}-input`).boundingClientRect()
    query.selectViewport().scrollOffset(() => {})
    query.exec(results => {
      if (!visible || turn !== scrollTurn || field !== active.value || !keyboardHeight) return
      const [rect, viewport] = results as [{ top: number; bottom: number } | null, { scrollTop: number } | null]
      if (!rect || !viewport) return
      const distance = rect.bottom > bottom - 12 ? rect.bottom - bottom + 12 : rect.top < 8 ? rect.top - 8 : 0
      if (distance) void uni.pageScrollTo({ scrollTop: Math.max(0, viewport.scrollTop + distance), duration: 120 })
    })
  })
}
function scrollToError(field: Field) {
  if (!visible || typeof uni.createSelectorQuery !== 'function') return
  const live = scopeGuard(), turn = lifetime
  const query = uni.createSelectorQuery().in(instance?.proxy)
  query.select(`#school-change-${field}`).boundingClientRect()
  query.selectViewport().scrollOffset(() => {})
  query.exec(results => {
    const [rect, viewport] = results as [{ top: number } | null, { scrollTop: number } | null]
    if (rect && viewport && live() && turn === lifetime && visible) void uni.pageScrollTo({ scrollTop: Math.max(0, rect.top + viewport.scrollTop - 16), duration: 180 })
  })
}
async function show() {
  visible = true
  if (picker && !picker.live()) {
    if (picker.path) unlink(picker.path)
    picker = undefined; uploading.value = false
  }
  const native = previewing || !!picker
  previewing = false
  normalHeight = measureHeight()
  if (picker?.path) void uploadSelected(picker)
  if (!native || !ready.value) await load()
}
function hide() {
  closeProtectedPreview()
  visible = false; lifetime++; readTurn++; reading.value = false; checked.value = false
  resetKeyboard()
  if (!picker && !previewing) {
    if (uploading.value) uploadError.value = '上传已中断，请重新选择材料'
    uploading.value = false
    clearFiles()
  }
}
onUnmounted(() => { visible = false; clear() })
defineExpose({ show, refresh: async () => { await load(); if (panel.value === 'directory') findSchools(true, true) }, hide })
</script>
<template>
  <view class="page change-page" :style="inset ? { paddingBottom: `${inset + 16}px` } : undefined">
    <button v-if="!session.user" :disabled="busy" @tap="signIn">微信登录并申请</button>
    <PageStatus v-if="!ready || !attempt" :busy="reading && !ready" :error="error" @retry="load" />
    <view v-if="request" class="card change-card">
      <text class="change-heading">{{ states[request.status] }}</text>
      <text>{{ request.from_school_name }} → {{ request.to_school_name }}</text>
      <text v-if="submissionResult || request.status !== 'pending'" class="change-hint" role="status">{{ submissionResult || processed }}</text>
      <template v-if="request.status === 'pending'">
        <text class="change-hint">提交：{{ formatBusinessDateTime(request.submitted_at) }}</text>
        <text class="change-hint">审核截止：{{ formatBusinessDateTime(request.review_due_at) }}（北京时间）</text>
        <button v-for="(document, index) in request.documents" :key="document.id" class="change-control" :disabled="locked || !document.available" @tap="preview(document)">
          {{ document.available ? `预览证明材料 ${index + 1}` : `材料 ${index + 1} 已不可用` }}
        </button>
        <text v-if="actionError" class="change-error" role="alert">{{ actionError }}</text>
        <view class="change-row">
          <button class="change-control" :disabled="locked" @tap="load">刷新申请进度</button>
          <button class="change-control" :disabled="locked" @tap="cancel">撤回申请</button>
        </view>
      </template>
    </view>
    <text v-if="session.user && !session.user.bound_school_id">尚未绑定学校，请先完成首次入驻。</text>
    <template v-if="canApply && policy">
      <view class="card change-card change-summary">
        <text class="change-hint">当前学校</text>
        <text class="change-heading">{{ currentSchoolName || request?.from_school_name || '已绑定学校' }}</text>
        <text class="change-hint">换校只变更学校归属，历史内容不迁移。</text>
      </view>
      <view class="card change-card">
        <view class="change-section"><text class="change-step">01</text><text class="change-heading">换校信息</text></view>
        <view id="school-change-target" class="change-field">
          <text class="lj-required-label">目标学校<text class="lj-required-mark">*</text></text>
          <button class="change-control change-picker" :class="{ 'change-invalid': fieldErrors.target }" :disabled="locked" @tap="openDirectory">
            <text>{{ target?.name || '请选择目标学校' }}</text><text aria-hidden="true">›</text>
          </button>
          <text v-if="fieldErrors.target" class="change-error">{{ fieldErrors.target }}</text>
        </view>
        <view id="school-change-relationship" class="change-field">
          <text class="lj-required-label">学生关系<text class="lj-required-mark">*</text></text>
          <view class="change-row" role="radiogroup" aria-label="学生关系">
            <button v-for="item in relations" :key="item.value" class="change-control" :class="{ 'change-selected': relationship === item.value }" role="radio" :aria-checked="relationship === item.value" :disabled="locked" @tap="relationship = item.value">{{ relationship === item.value ? '✓ ' : '' }}{{ item.label }}</button>
          </view>
          <text v-if="fieldErrors.relationship" class="change-error">{{ fieldErrors.relationship }}</text>
        </view>
      </view>
      <view class="card change-card">
        <view class="change-section"><text class="change-step">02</text><text class="change-heading">申请资料</text></view>
        <view id="school-change-name" class="change-field">
          <text class="lj-required-label">姓名<text class="lj-required-mark">*</text></text>
          <view class="input lj-field change-input" :class="{ 'change-invalid': fieldErrors.name }"><input id="school-change-name-input" :value="studentName" class="lj-field__input" aria-label="姓名" aria-required="true" :disabled="locked" :adjust-position="false" :focus="focused === 'name'" :maxlength="100" confirm-type="next" placeholder="证明材料中的姓名" @input="updateInput('name', $event)" @focus="focusInput('name')" @blur="blurInput('name')" @confirm="focused = 'number'" @keyboardheightchange="keyboardChange" /></view>
          <text v-if="fieldErrors.name" class="change-error">{{ fieldErrors.name }}</text>
        </view>
        <view id="school-change-number" class="change-field">
          <text class="lj-required-label">学生编号<text v-if="policy.student_number_required" class="lj-required-mark">*</text><text v-else class="change-hint">（选填）</text></text>
          <view class="input lj-field change-input" :class="{ 'change-invalid': fieldErrors.number }"><input id="school-change-number-input" :value="studentNumber" class="lj-field__input" type="text" aria-label="学生编号" :aria-required="policy.student_number_required" :disabled="locked" :adjust-position="false" :focus="focused === 'number'" :maxlength="100" confirm-type="next" placeholder="请输入学生编号" @input="updateInput('number', $event)" @focus="focusInput('number')" @blur="blurInput('number')" @confirm="focused = 'reason'" @keyboardheightchange="keyboardChange" /></view>
          <text v-if="fieldErrors.number" class="change-error">{{ fieldErrors.number }}</text>
        </view>
        <view id="school-change-reason" class="change-field">
          <text class="lj-required-label">申请原因<text class="lj-required-mark">*</text></text>
          <textarea id="school-change-reason-input" :value="reason" class="input change-reason" :class="{ 'change-invalid': fieldErrors.reason }" aria-label="申请原因" aria-required="true" :disabled="locked" :adjust-position="false" :focus="focused === 'reason'" :maxlength="500" :show-confirm-bar="false" placeholder="例如选错学校、转学或升学" @input="updateInput('reason', $event)" @focus="focusInput('reason')" @blur="blurInput('reason')" @keyboardheightchange="keyboardChange" />
          <text v-if="fieldErrors.reason" class="change-error">{{ fieldErrors.reason }}</text>
        </view>
      </view>
      <view id="school-change-documents" class="card change-card">
        <view class="change-card-title">
          <view class="change-section"><text class="change-step">03</text><text class="change-heading">证明材料<text class="lj-required-mark">*</text></text></view>
          <button class="change-link" :disabled="sending" @tap="openNotice">处理告知 ›</button>
        </view>
        <text class="change-hint">请上传目标学校在读或新生的证明，可遮盖无关信息。</text>
        <text class="change-hint">JPEG / PNG / WebP，单张 ≤ {{ fileLimit(policy.max_file_bytes) }}，合计 ≤ {{ fileLimit(policy.max_total_bytes) }}</text>
        <view v-for="(document, index) in documents" :key="document.id" class="change-material">
          <image v-if="previews[document.id]" :src="previews[document.id]" mode="aspectFit" class="change-thumbnail" :aria-label="`预览证明材料 ${index + 1}`" @tap="!locked && preview(document)" />
          <view class="change-material-info">
            <text>材料 {{ index + 1 }}</text>
            <button class="change-link" :disabled="locked" @tap="preview(document)">点击预览</button>
          </view>
          <button class="change-link change-remove" :disabled="locked" :aria-label="`移除材料 ${index + 1}`" @tap="removeDocument(document.id)">移除</button>
        </view>
        <button class="change-control change-upload" :disabled="locked || documents.length >= policy.max_documents" @tap="upload">{{ uploading ? '正在添加材料…' : '上传证明' }}</button>
        <text class="change-hint" role="status">已上传 {{ documents.length }} / {{ policy.max_documents }} 张</text>
        <text v-if="uploadResult" class="change-hint" role="status">{{ uploadResult }}</text>
        <text v-if="fieldErrors.documents || uploadError" class="change-error" role="alert">{{ fieldErrors.documents || uploadError }}</text>
        <view id="school-change-consent" class="change-field change-consent">
          <button class="change-control change-picker" role="checkbox" :aria-checked="consent" :disabled="locked" @tap="toggleConsent">
            <text class="change-check">{{ consent ? '☑' : '☐' }}</text><text>我已阅读并确认处理告知</text>
          </button>
          <text v-if="fieldErrors.consent" class="change-error">{{ fieldErrors.consent }}</text>
        </view>
      </view>
      <view class="change-actions">
        <text v-if="actionError || Object.keys(fieldErrors).length" class="change-error" role="alert">{{ actionError || '请检查标出的申请信息' }}</text>
        <template v-if="attempt && !sending">
          <text class="change-hint" role="status">{{ error || (checked ? (attempt.payload.consent_version === policy.version ? '暂未查到本次申请。可继续核对，或重试同一笔提交。' : '处理告知已更新，原申请仍待核对，暂不能重试。') : '提交结果待确认，请核对申请状态。') }}</text>
          <button class="primary change-control" :disabled="busy || reading" @tap="load">{{ reading ? '正在核对…' : '核对申请状态' }}</button>
          <button v-if="checked && attempt.payload.consent_version === policy.version" class="change-control" :disabled="reading" @tap="retrySubmission">重试原申请</button>
        </template>
        <button v-else class="primary change-control" :disabled="locked" @tap="submit">{{ sending ? '正在提交…' : '提交换校申请' }}</button>
        <text class="change-hint">审核期限 {{ policy.review_working_days }} 个工作日，逾期未完成审核将自动驳回。</text>
      </view>
    </template>
    <view v-if="panel" class="change-overlay" @tap="panel = ''">
      <view class="change-sheet" role="dialog" :aria-label="panel === 'directory' ? '选择目标学校' : '处理告知'" @tap.stop>
        <view class="change-card-title">
          <text class="change-heading">{{ panel === 'directory' ? '选择目标学校' : '处理告知' }}</text>
          <button class="change-link" @tap="panel = ''">关闭</button>
        </view>
        <template v-if="panel === 'directory'">
          <SearchControls v-model="search" placeholder="输入学校名称" :disabled="busy" search-label="搜索" @submit="findSchools()" />
          <scroll-view scroll-y class="change-sheet-scroll">
            <text v-if="directoryState !== 'ready' || !schools.length" class="change-directory-state" role="status">{{ directoryState === 'loading' ? '正在搜索…' : directoryState === 'error' ? '搜索失败，请重试' : directoryState === 'idle' ? '输入学校名称后搜索' : '未找到学校，请换个关键词' }}</text>
            <button v-for="school in schools" :key="school.id" class="change-control change-picker" :class="{ 'change-selected': target?.id === school.id }" :disabled="busy" @tap="target = school; panel = ''">{{ target?.id === school.id ? '✓ ' : '' }}{{ school.name }}</button>
            <button v-if="more" class="change-control" :disabled="busy" @tap="findSchools(false)">加载更多</button>
          </scroll-view>
        </template>
        <scroll-view v-else scroll-y class="change-sheet-scroll"><text class="change-notice">{{ policy?.notice }}</text></scroll-view>
      </view>
    </view>
    <page-container :show="!!protectedPreview" position="center" :duration="0" custom-style="height: 100%; background: #111827;" @beforeleave="closeProtectedPreview">
      <ImagePreview v-if="protectedPreview" :source="protectedPreview.path" title="证明材料" @close="closeProtectedPreview" @image-error="failProtectedImage">
        <text role="status">{{ protectedPreview.error || '正在加载证明材料…' }}</text>
        <button v-if="protectedPreview.error" @tap="previewPending(protectedPreview.document)">重试预览</button>
      </ImagePreview>
    </page-container>
  </view>
</template>

<style scoped>
.change-page { display: flex; flex-direction: column; gap: 20rpx; padding-inline: 24rpx; }
.change-card, .change-field, .change-actions { display: flex; flex-direction: column; min-width: 0; }
.change-card { gap: 20rpx; margin: 0; padding: 26rpx; }
.change-summary { gap: 8rpx; background: #edf7f2; }
.change-heading { color: #172923; font-size: 30rpx; font-weight: 700; overflow-wrap: anywhere; }
.change-hint, .change-error { display: block; font-size: 25rpx; line-height: 1.5; }
.change-hint { color: #52625a; }
.change-error, .change-remove { color: #a12828; }
.change-field { gap: 10rpx; }
.change-section, .change-card-title, .change-row, .change-material { display: flex; align-items: center; gap: 16rpx; }
.change-card-title { justify-content: space-between; flex-wrap: wrap; }
.change-step { flex-shrink: 0; padding: 4rpx 10rpx; border-radius: 8rpx; background: #e5f1e8; color: #28654c; font-size: 20rpx; font-weight: 700; }
.change-row > button { flex: 1; }
.change-page .change-control, .change-page .change-link { min-height: 44px; margin: 0; white-space: normal; line-height: 1.35; overflow-wrap: anywhere; }
.change-page .change-control { padding: 12rpx 18rpx; border-radius: 14rpx; }
.change-page .change-picker { display: flex; justify-content: space-between; align-items: center; gap: 12rpx; width: 100%; text-align: left; }
.change-page .change-selected { border-color: #538c76; background: #e7f4ed; color: #225641; }
.change-page .change-invalid { border-color: #a12828; }
.change-page .primary:not([disabled]) { border-color: #24654b; background: #24654b; }
.change-page .change-link { flex-shrink: 0; border: 0; box-shadow: none; padding: 0 8rpx; background: transparent; color: #28654c; font-size: 26rpx; }
.change-page .change-remove { color: #a12828; }
.change-input { min-height: 44px; }
.change-input, .change-reason { margin: 0; }
.change-reason { width: 100%; min-height: 76px; height: 76px; box-sizing: border-box; }
.change-material { padding: 10rpx 14rpx; border-radius: 14rpx; background: #f3f7f5; }
.change-thumbnail { flex-shrink: 0; width: 112rpx; height: 112rpx; border-radius: 12rpx; background: #e4ece7; }
.change-material-info { flex: 1; min-width: 0; }
.change-page .change-upload { border-style: dashed; }
.change-consent { border-top: 1px solid #e2ebe5; padding-top: 12rpx; }
.change-consent .change-picker { justify-content: flex-start; }
.change-check { color: #28654c; font-size: 34rpx; }
.change-actions { gap: 12rpx; text-align: center; }
.change-actions > button, .change-sheet-scroll > button { width: 100%; }
.change-overlay { position: fixed; inset: 0; z-index: 20; display: flex; align-items: flex-end; background: rgba(14, 28, 22, .45); }
.change-sheet { box-sizing: border-box; width: 100%; padding: 24rpx 28rpx calc(20rpx + env(safe-area-inset-bottom)); border-radius: 30rpx 30rpx 0 0; background: #fff; }
.change-sheet-scroll { height: 44vh; }
.change-sheet-scroll .change-control { margin-top: 10rpx; }
.change-notice { display: block; padding: 12rpx 0; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.change-directory-state { display: block; padding: 20rpx 0; color: #52625a; }
</style>
