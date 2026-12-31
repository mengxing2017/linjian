<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { session } from '../../../../features/identity/session'
import CustomerContactSession from '../../../../features/operations/CustomerContactSession.vue'
import ImagePreview from '../../../../features/operations/ImagePreview.vue'
import { onScopeChange, scopeKey } from '../../../../features/school-context/context'
import AppIcon from '../../../../shared/AppIcon.vue'
import { readLocalFile, writeLocalFile } from '../../../../shared/local-files'
import { discardMaterials, materialGroup, materialPath } from '../../../../shared/material-cache'
import { verifications, type Application, type Business, type Kind, type Material, type Qualification } from './api/client'

const names = { student: '学生证明', license: '营业执照', portrait: '身份证人像面', emblem: '身份证国徽面' }
const statusNames = { pending: '待审核', approved: '已通过', rejected: '已驳回', withdrawn: '已撤回' }
const merchantPurposes = ['license', 'portrait', 'emblem'] as const
const types = ['student', 'merchant'] as const
const subjects = [{ value: 'enterprise', label: '企业' }, { value: 'individual', label: '个体工商户' }] as const
type LocalMaterial = Material & { path: string }
type Gallery = { materials: Material[]; index: number; application?: Application; path: string; error: string }
type Current = () => boolean

const kind = ref<Kind>('student')
const policy = ref<Awaited<ReturnType<typeof verifications.policy>>>()
const contacts = shallowRef<InstanceType<typeof CustomerContactSession>>()
const contactPanel = ref(false)
const contactLoading = ref(false)
const rows = ref<Application[]>([])
const qualifications = ref<Qualification[]>([])
const pending = ref<Partial<Record<Kind, Application>>>({})
const drafts = ref<Record<Kind, LocalMaterial[]>>({ student: [], merchant: [] })
const studentNumber = ref('')
const emptyBusiness = (): Business => ({ subject: 'enterprise', name: '', tax_number: '', address: '', scope: '' })
const business = ref(emptyBusiness())
const privacyOpen = ref(false)
const guideOpen = ref(false)
const busy = ref(false)
const refreshing = ref(false)
const error = ref('')
const page = ref(1)
const hasMore = ref(false)
const uploadSlot = ref<number>()
const uploadError = ref<{ index: number; message: string }>()
const gallery = shallowRef<Gallery>()
const unavailable = ref<string[]>([])
let lifetime = 0
let contactTurn = 0
let visible = false
let expiryTimer: ReturnType<typeof setTimeout> | undefined
let picker: { scope: string; resume?: (visible: boolean) => void } | undefined

const qualification = computed(() => qualifications.value.find(item => item.kind === kind.value))
const materials = computed(() => drafts.value[kind.value])
const canApply = computed(() => !!policy.value && !pending.value[kind.value] && (kind.value === 'merchant' || !qualification.value))
const holder = computed(() => business.value.subject === 'enterprise' ? '法定代表人' : '经营者')
const slots = computed(() => kind.value === 'student'
  ? Array.from({ length: policy.value?.max_student_images ?? 0 }, (_, index) => ({ purpose: 'student' as const, material: materials.value[index], name: `证明 ${index + 1}` }))
  : merchantPurposes.map(purpose => ({ purpose, material: materials.value.find(item => item.purpose === purpose), name: names[purpose] })))
const galleryTitle = computed(() => {
  const current = gallery.value
  const material = current?.materials[current.index]
  return material?.purpose === 'student' ? `学生证明 ${(current?.index ?? 0) + 1}` : material ? names[material.purpose] : '材料预览'
})
const label = (value: Kind) => value === 'student' ? '学生认证' : '商家认证'
const date = (value: string) => new Date(value).toLocaleString()
const failureMessage = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback

function run(action: (current: Current) => Promise<void>) {
  if (busy.value || !visible) return
  const turn = lifetime
  const scope = scopeKey()
  const current = () => turn === lifetime && scope === scopeKey()
  busy.value = true
  error.value = ''
  return action(current).catch(failure => {
    if (current()) error.value = failureMessage(failure, '操作失败，请重试')
  }).finally(() => {
    if (current()) { busy.value = false; refreshing.value = false }
  })
}

async function list(current: Current, next = 1, updatePolicy = false) {
  const [result, student, merchant, nextPolicy] = await Promise.all([
    verifications.own(next),
    next === 1 ? verifications.pending('student') : undefined,
    next === 1 ? verifications.pending('merchant') : undefined,
    updatePolicy ? verifications.policy() : undefined,
  ])
  if (!current()) return
  rows.value = next === 1 ? result.items : [...rows.value, ...result.items]
  qualifications.value = result.qualifications
  if (next === 1) {
    pending.value = { student, merchant }
    const allowed = [student, merchant].filter(canPreview)
    discardMaterials((group, id) => group.startsWith('["verification",') && !allowed.some(item => verificationGroup(item) === group && item.materials.some(material => material.id === id && !unavailable.value.includes(id))))
    const open = gallery.value?.application
    if (open && !allowed.some(item => verificationGroup(item) === verificationGroup(open))) closeGallery()
  }
  if (nextPolicy) policy.value = nextPolicy
  page.value = next
  hasMore.value = !!result.page?.has_more
}

function refresh() {
  return run(current => { refreshing.value = true; return list(current, 1, true) })
}

function switchKind(value: Kind) {
  if (kind.value === value || busy.value) return
  kind.value = value
  privacyOpen.value = false
  guideOpen.value = false
  uploadError.value = undefined
  error.value = ''
  closeGallery()
}

async function openContact() {
  const component = contacts.value
  const school = session.user?.bound_school_id
  if (!component || !school || contactLoading.value) return
  const turn = ++contactTurn
  const scope = scopeKey()
  contactPanel.value = true
  contactLoading.value = true
  await component.show({ state: 'ready', school })
  if (turn !== contactTurn || scope !== scopeKey() || !visible) return
  contactLoading.value = false
  if (component.state === 'ready' && component.serviceAvailable) {
    contactPanel.value = false
    void component.open('service')
  }
}

function closeContact() {
  contactTurn++
  contactPanel.value = false
  contactLoading.value = false
  contacts.value?.hide()
}

async function chooseImage(current: Current) {
  const choice: NonNullable<typeof picker> = { scope: scopeKey() }
  picker = choice
  try {
    const result = await uni.chooseImage({ count: 1 })
    if (!current() || (!visible && !await new Promise<boolean>(resolve => { choice.resume = resolve }))) return
    return result.tempFilePaths[0]
  } catch (failure) {
    if (!current() || /cancel/i.test(String((failure as { errMsg?: string })?.errMsg ?? failure))) return
    if (visible || await new Promise<boolean>(resolve => { choice.resume = resolve })) throw failure
  } finally {
    if (picker === choice) picker = undefined
  }
}

function upload(index: number) {
  const slot = slots.value[index]
  const category = kind.value
  if (!slot || (!slot.material && category === 'student' && index !== materials.value.length)) return
  return run(async current => {
    uploadSlot.value = index
    uploadError.value = undefined
    try {
      const path = await chooseImage(current)
      if (!path || !current()) return
      const bytes = await readLocalFile(path)
      if (!current()) return
      if (policy.value && bytes.byteLength > policy.value.max_image_bytes) throw new Error('图片超过大小限制')
      const uploaded = await verifications.upload(slot.purpose, bytes)
      if (!current()) return
      const replacement = { ...uploaded, path }
      const items = drafts.value[category]
      const previous = items.findIndex(item => item.id === slot.material?.id)
      if (previous >= 0) items.splice(previous, 1, replacement)
      else items.push(replacement)
    } catch (failure) {
      if (current()) uploadError.value = { index, message: failureMessage(failure, '图片上传失败，请重试') }
    } finally {
      if (current()) uploadSlot.value = undefined
    }
  })
}

function removeMaterial(id: string) {
  drafts.value[kind.value] = materials.value.filter(item => item.id !== id)
  uploadError.value = undefined
}

function resetForm(category: Kind) {
  drafts.value[category] = []
  if (category === 'student') studentNumber.value = ''
  else business.value = emptyBusiness()
}

function submit() {
  const category = kind.value
  return run(async current => {
    const first = materials.value[0]
    if (!first) throw new Error(category === 'student' ? '请至少上传一张学生证明' : '请上传营业执照和身份证双面')
    if (category === 'merchant' && !merchantPurposes.every(purpose => materials.value.some(item => item.purpose === purpose))) throw new Error('请上传营业执照和身份证双面')
    if (category === 'student' && !studentNumber.value.trim()) throw new Error('请填写本人学号')
    if (category === 'merchant' && [business.value.name, business.value.tax_number, business.value.address, business.value.scope].some(value => !value.trim())) throw new Error('请按营业执照填写全部信息')
    const result = await verifications.submit({ id: first.id, kind: category, materials: materials.value.map(item => item.id), ...(category === 'student' ? { student_number: studentNumber.value } : { business: { ...business.value } }) })
    if (!current()) return
    resetForm(category)
    pending.value[category] = result.status === 'pending' ? result : undefined
    rows.value = [result, ...rows.value.filter(item => item.id !== result.id)]
    await list(current)
  })
}

function cancel() {
  const item = qualification.value
  if (!item) return
  return run(async current => {
    const result = await uni.showModal({ title: '注销商家认证', content: '提交后将移除商家认证标识。' })
    if (!result.confirm || !current()) return
    await verifications.cancel(item.id)
    if (current()) await list(current)
  })
}

function withdraw(item: Application) {
  return run(async current => {
    await verifications.withdraw(item)
    if (current()) await list(current)
  })
}

function canPreview(item?: Application): item is Application {
  return !!item && item.status === 'pending' && item.materials.some(material => !unavailable.value.includes(material.id)) && Date.parse(item.deadline) > Date.now()
}

function closeGallery() {
  gallery.value = undefined
  globalThis.clearTimeout(expiryTimer)
}

function openDraft(material: LocalMaterial) {
  const items = slots.value.flatMap(slot => slot.material ? [slot.material] : [])
  void showMaterial(items, items.findIndex(item => item.id === material.id))
}

function expireGallery() {
  const application = gallery.value?.application
  if (application) discardMaterials(group => group === verificationGroup(application))
  closeGallery()
  const turn = lifetime
  error.value = '材料已不可查看'
  void refresh()?.then(() => { if (visible && turn === lifetime) error.value = '材料已不可查看' })
}

function verificationGroup(application: Application) {
  return materialGroup('verification', session.user?.id, session.user?.bound_school_id, application.id, application.revision)
}
function readProof(application: Application, material: Material, background = false) {
  return materialPath(verificationGroup(application), material.id, Date.parse(application.deadline), 'png',
    signal => background ? verifications.preview(material.id, false, signal, 'background') : verifications.preview(material.id, false, signal), writeLocalFile)
}
async function showMaterial(items: Material[], index: number, application?: Application) {
  const material = items[index]
  if (!material) return
  closeGallery()
  if (!application) {
    gallery.value = { materials: items, index, path: (material as LocalMaterial).path, error: '' }
    return
  }
  if (!canPreview(application)) { expireGallery(); return }
  const scope = scopeKey()
  const frame: Gallery = { materials: items, index, application, path: '', error: '' }
  gallery.value = frame
  expiryTimer = setTimeout(expireGallery, Math.min(Date.parse(application.deadline) - Date.now(), 2_147_483_647))
  const current = () => visible && scopeKey() === scope && gallery.value === frame
  try {
    const path = await readProof(application, material)
    if (!current()) return
    gallery.value = { ...frame, path }
    const next = items[index + 1]
    if (next) void readProof(application, next, true).catch(() => {})
  } catch (failure) {
    if (!current()) return
    const status = (failure as { status?: number })?.status
    if (status === 403 || status === 404 || status === 410) {
      unavailable.value = [...unavailable.value, material.id]
      expireGallery()
      return
    }
    gallery.value = { ...frame, error: '材料加载失败，请重试' }
  }
}

function openRecord(item: Application) {
  const available = item.materials.filter(material => !unavailable.value.includes(material.id))
  const items = item.kind === 'student' ? available : merchantPurposes.flatMap(purpose => available.filter(material => material.purpose === purpose))
  void showMaterial(items, 0, item)
}

function moveGallery(index: number) {
  const current = gallery.value
  if (current) void showMaterial(current.materials, index, current.application)
}

function imageFailed() {
  const current = gallery.value
  if (!current?.path) return
  if (current.application) discardMaterials((group, id) => group === verificationGroup(current.application!) && id === current.materials[current.index]?.id)
  gallery.value = { ...current, path: '', error: current.application ? '材料显示失败，请重试' : '图片已无法读取，请重新选择' }
}

function show() {
  visible = true
  if (picker?.scope === scopeKey()) { picker?.resume?.(true); return }
  return refresh()
}

function clear() {
  closeContact()
  closeGallery()
  lifetime++
  picker?.resume?.(false)
  picker = undefined
  busy.value = false
  refreshing.value = false
  policy.value = undefined
  rows.value = []
  qualifications.value = []
  pending.value = {}
  unavailable.value = []
  page.value = 1
  hasMore.value = false
  privacyOpen.value = false
  guideOpen.value = false
  uploadSlot.value = undefined
  uploadError.value = undefined
  error.value = ''
  resetForm('student')
  resetForm('merchant')
}

function hide() {
  visible = false
  if (picker?.scope === scopeKey()) { closeContact(); closeGallery(); return }
  clear()
}

const stopScope = onScopeChange(() => { discardMaterials(); clear(); if (visible && session.user?.bound_school_id) void refresh() })
onUnmounted(() => { visible = false; stopScope(); clear() })
defineExpose({ show, refresh, hide })
</script>

<template>
  <view class="verification-screen">
    <view class="verification-toolbar">
      <view class="verification-tabs" role="group" aria-label="认证类型">
        <button v-for="type in types" :key="type" class="verification-tab" :class="{ selected: type === kind }" :aria-pressed="type === kind" :disabled="busy" @tap="switchKind(type)">{{ label(type) }}</button>
      </view>
      <button class="verification-icon" :aria-label="refreshing ? '正在刷新认证状态' : '刷新认证状态'" :disabled="busy" @tap="refresh">
        <view class="verification-refresh" :class="{ spinning: refreshing }" aria-hidden="true" />
      </button>
      <CustomerContactSession ref="contacts">
        <button class="verification-icon" aria-label="平台客服" @tap="openContact"><AppIcon name="service" :size="40" /></button>
      </CustomerContactSession>
    </view>
    <view v-if="error" class="verification-error" role="alert">{{ error }}</view>
    <view class="verification-disclosure">
      <button class="verification-disclosure-toggle" :aria-expanded="privacyOpen" @tap="privacyOpen = !privacyOpen">材料与隐私说明<view class="verification-chevron" :class="{ expanded: privacyOpen }" aria-hidden="true" /></button>
      <view v-if="privacyOpen" class="verification-copy">
        <text>材料仅供本次身份审核。本人和平台审核人员可在允许期限内访问。待审的学生认证材料也可由本校具备学生审核权限的管理员查阅；待审的商家认证材料仅向平台审核人员和经平台单独授权的本校管理员开放。未提交的材料自上传起三天内清理，结案材料自结案起三天内清理。材料及副本不归档、不备份。</text>
        <text v-if="kind === 'student'">学号加密保存，用于同校查重和本人到期重新申请。未通过或撤回的申请在结案后三天内清理本次学号。</text>
      </view>
    </view>
    <view v-if="qualification" class="verification-panel">
      <text class="verification-heading">{{ label(kind) }}已生效</text>
      <text class="verification-hint">有效期至 {{ date(qualification.expires_at) }}</text>
      <button v-if="kind === 'merchant'" class="verification-action" :disabled="busy" @tap="cancel">注销商家认证</button>
    </view>
    <view v-if="canApply" class="verification-panel">
      <label v-if="kind === 'student'" class="verification-field">
        <text class="lj-required-label">本人学号<text class="lj-required-mark" aria-hidden="true">*</text></text>
        <input v-model="studentNumber" class="verification-input" aria-label="本人学号" aria-required="true" maxlength="64" placeholder="填写学校发放的学号" />
      </label>
      <view v-else class="verification-fields">
        <view class="verification-tabs full" role="group" aria-label="经营主体类型">
          <button v-for="subject in subjects" :key="subject.value" class="verification-tab" :class="{ selected: subject.value === business.subject }" :aria-pressed="subject.value === business.subject" @tap="business.subject = subject.value">{{ subject.label }}</button>
        </view>
        <label class="verification-field full"><text class="lj-required-label">主体名称<text class="lj-required-mark" aria-hidden="true">*</text></text><input v-model="business.name" class="verification-input" aria-label="主体名称" aria-required="true" maxlength="200" placeholder="填写营业执照上的名称" /></label>
        <label class="verification-field"><text class="lj-required-label">税号<text class="lj-required-mark" aria-hidden="true">*</text></text><input v-model="business.tax_number" class="verification-input" aria-label="税号" aria-required="true" maxlength="64" placeholder="填写税号" /></label>
        <label class="verification-field"><text class="lj-required-label">营业地址<text class="lj-required-mark" aria-hidden="true">*</text></text><input v-model="business.address" class="verification-input" aria-label="营业地址" aria-required="true" maxlength="300" placeholder="填写营业地址" /></label>
        <label class="verification-field full"><text class="lj-required-label">经营范围<text class="lj-required-mark" aria-hidden="true">*</text></text><textarea v-model="business.scope" class="verification-input" aria-label="经营范围" aria-required="true" maxlength="1000" auto-height placeholder="填写营业执照上的经营范围" /></label>
      </view>
      <view class="verification-section-title">
        <view class="verification-heading"><text class="lj-required-label">{{ kind === 'student' ? '学生证明' : '审核材料' }}<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
        <text class="verification-hint">{{ materials.length }} / {{ slots.length }}</text>
      </view>
      <text v-if="kind === 'student'" class="verification-hint">发放学号后方可申请，至少一张图片须清晰显示本人学号。</text>
      <text v-else class="verification-hint">请上传营业执照及{{ holder }}身份证双面。请先遮掩身份证非必要信息。</text>
      <view class="verification-disclosure">
        <button class="verification-disclosure-toggle" :aria-expanded="guideOpen" @tap="guideOpen = !guideOpen">{{ kind === 'student' ? '可受理的学生证明' : '身份证保留与遮掩说明' }}<view class="verification-chevron" :class="{ expanded: guideOpen }" aria-hidden="true" /></button>
        <view v-if="guideOpen" class="verification-copy">
          <text v-if="kind === 'student'">可上传 1–{{ slots.length }} 张能证明学生身份的图片，例如学生证、电子学生证、录取或在读证明。</text>
          <template v-else>
            <text>人像面保留姓名和人像，遮掩号码、住址、出生日期、性别和民族。</text>
            <text>国徽面保留国徽、证件名称和有效期，遮掩签发机关。</text>
          </template>
        </view>
      </view>
      <view class="verification-slots">
        <view v-for="(slot, index) in slots" :key="index" class="verification-slot">
          <view v-if="kind === 'student' && index > materials.length" class="verification-tile placeholder" aria-hidden="true" />
          <button v-else-if="slot.material" class="verification-tile filled" :aria-label="`预览${slot.name}`" @tap="openDraft(slot.material)">
            <image class="verification-tile-image" :src="slot.material.path" mode="aspectFit" />
          </button>
          <button v-else class="verification-tile" :aria-label="`添加${slot.name}`" :disabled="busy" @tap="upload(index)">
            <text class="verification-plus" aria-hidden="true">+</text><text>{{ uploadSlot === index ? '处理中…' : '添加图片' }}</text>
          </button>
          <view class="verification-slot-name"><text class="lj-required-label">{{ slot.name }}<text v-if="kind === 'merchant'" class="lj-required-mark" aria-hidden="true">*</text></text></view>
          <view v-if="slot.material" class="verification-slot-actions">
            <button class="verification-action" :disabled="busy" :aria-label="`替换${slot.name}`" @tap="upload(index)">{{ uploadSlot === index ? '处理中…' : '替换' }}</button>
            <button class="verification-action" :disabled="busy" :aria-label="`移除${slot.name}`" @tap="removeMaterial(slot.material.id)">移除</button>
          </view>
          <text v-if="uploadError?.index === index" class="verification-error" role="alert">{{ uploadError.message }}</text>
        </view>
      </view>
      <button class="verification-primary" :disabled="busy" @tap="submit">提交{{ label(kind) }}</button>
    </view>
    <view class="verification-panel">
      <text class="verification-heading">申请记录</text>
      <text v-if="!rows.length" class="verification-hint">{{ refreshing ? '正在加载…' : '暂无申请' }}</text>
      <view v-for="item in rows" :key="item.id" class="verification-record">
        <view class="verification-section-title"><text>{{ label(item.kind) }}</text><text class="verification-status" :class="item.status">{{ statusNames[item.status] }}</text></view>
        <text class="verification-hint">{{ date(item.submitted_at) }}</text>
        <text v-if="item.status === 'pending'" class="verification-hint">审核截止 {{ date(item.deadline) }}</text>
        <text v-if="item.reason" class="verification-hint">{{ item.reason }}</text>
        <view v-if="item.status === 'pending'" class="verification-record-actions">
          <button v-if="canPreview(item)" class="verification-action" :disabled="busy" @tap="openRecord(item)">查看本次材料</button>
          <button class="verification-action" :disabled="busy" @tap="withdraw(item)">撤回</button>
        </view>
      </view>
      <button v-if="hasMore" class="verification-action" :disabled="busy" @tap="run(current => list(current, page + 1))">加载更多</button>
    </view>
    <view v-if="contactPanel" class="verification-mask" @tap="closeContact" @touchmove.stop.prevent>
      <view class="verification-panel verification-contact" role="dialog" aria-modal="true" aria-label="平台客服" @tap.stop>
        <view class="verification-section-title"><text class="verification-heading">平台客服</text><button class="verification-action" @tap="closeContact">关闭</button></view>
        <text class="verification-hint" role="status">{{ contactLoading ? '正在加载客服二维码…' : contacts?.error || '平台客服暂未配置联系方式' }}</text>
        <button v-if="!contactLoading && contacts?.state === 'error'" class="verification-action" @tap="openContact">重试</button>
      </view>
    </view>
    <page-container :show="!!gallery" position="center" :duration="0" custom-style="height: 100%; background: #111827;" @beforeleave="closeGallery">
      <ImagePreview v-if="gallery" :source="gallery.path" :title="galleryTitle" @close="closeGallery" @image-error="imageFailed">
        <view class="verification-preview-message">
          <text role="status">{{ gallery.error || '正在加载材料…' }}</text>
          <button v-if="gallery.error && gallery.application" class="verification-gallery-button" size="mini" @tap="moveGallery(gallery.index)">重试</button>
        </view>
        <template #footer>
          <view class="verification-preview-actions">
            <button class="verification-gallery-button" size="mini" :disabled="gallery.index === 0" @tap="moveGallery(gallery.index - 1)">上一张</button>
            <text>{{ gallery.index + 1 }} / {{ gallery.materials.length }}</text>
            <button class="verification-gallery-button" size="mini" :disabled="gallery.index + 1 === gallery.materials.length" @tap="moveGallery(gallery.index + 1)">下一张</button>
          </view>
        </template>
      </ImagePreview>
    </page-container>
  </view>
</template>

<style scoped>
.verification-screen { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px calc(22px + env(safe-area-inset-bottom)); color: #172a3a; }
.verification-icon, .verification-tab, .verification-disclosure-toggle, .verification-tile, .verification-action, .verification-primary, .verification-gallery-button { box-sizing: border-box; margin: 0; }
.verification-icon::after, .verification-tab::after, .verification-disclosure-toggle::after, .verification-tile::after, .verification-action::after, .verification-primary::after, .verification-gallery-button::after { border: 0; }
.verification-toolbar, .verification-section-title { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.verification-tabs { display: flex; min-width: 0; flex: 1; gap: 3px; padding: 3px; border-radius: 12px; background: #e4ebf4; }
.verification-tabs .verification-tab { flex: 1; min-width: 0; min-height: 38px; padding: 0 4px; border: 0; border-radius: 9px; background: transparent; color: #435871; font-size: 14px; font-weight: 600; white-space: nowrap; }
.verification-tabs .verification-tab.selected { background: #fff; color: #174b99; box-shadow: 0 1px 3px #1c48791c; }
.verification-icon { display: flex; align-items: center; justify-content: center; flex: 0 0 44px; width: 44px; min-width: 44px; height: 44px; padding: 0; border: 1px solid #e0e8f2; border-radius: 12px; background: #fff; color: #385b86; }
.verification-refresh { position: relative; width: 15px; height: 15px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; }
.verification-refresh::after { content: ''; position: absolute; top: -3px; right: -2px; width: 6px; height: 6px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; }
.spinning { animation: verification-spin 0.9s linear infinite; }
@keyframes verification-spin { to { transform: rotate(360deg); } }
.verification-disclosure { border-radius: 10px; background: #eaf0f8; color: #3e5674; }
.verification-disclosure .verification-disclosure-toggle { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 36px; padding: 6px 10px; background: transparent; color: inherit; text-align: left; font-size: 13px; font-weight: 600; line-height: 1.4; }
.verification-chevron { width: 7px; height: 7px; margin: 0 4px 4px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
.verification-chevron.expanded { transform: rotate(225deg); margin-bottom: -3px; }
.verification-copy { display: flex; flex-direction: column; gap: 5px; padding: 0 10px 10px; }
.verification-panel { display: flex; flex-direction: column; gap: 10px; padding: 13px; border: 1px solid #e0e8f2; border-radius: 15px; background: #fff; }
.verification-heading { font-size: 15px; font-weight: 700; }
.verification-copy, .verification-hint, .verification-error { font-size: 12px; line-height: 1.6; }
.verification-hint { color: #53667b; }
.verification-error { color: #a32820; }
.verification-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.full { grid-column: 1 / -1; }
.verification-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12px; font-weight: 600; }
.verification-input { width: 100%; min-height: 40px; padding: 8px 10px; box-sizing: border-box; border: 1px solid #dce5ef; border-radius: 8px; background: #f8fafc; font-size: 14px; font-weight: 400; }
.verification-slots { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
.verification-slot { display: flex; flex-direction: column; gap: 4px; min-width: 0; text-align: center; }
.verification-tile { display: flex; flex-direction: column; justify-content: center; align-items: center; width: 100%; min-height: 80px; padding: 4px; border: 1px dashed #9bb5d7; border-radius: 10px; background: #f4f8fe; color: #20599d; font-size: 12px; line-height: 1.3; overflow-wrap: anywhere; }
.verification-tile.placeholder { opacity: .55; box-sizing: border-box; }
.verification-tile.filled { height: 80px; padding: 0; overflow: hidden; border-style: solid; }
.verification-tile .verification-tile-image { width: 100%; height: 100%; }
.verification-plus { font-size: 23px; line-height: 1; }
.verification-slot-name { font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
.verification-slot-name .lj-required-label { white-space: normal; }
.verification-slot-actions, .verification-record-actions { display: flex; flex-wrap: wrap; justify-content: space-around; gap: 2px; }
.verification-action { min-width: 44px; min-height: 44px; padding: 4px; border: 0; background: transparent; color: #235b9f; font-size: 12px; line-height: 1.5; }
.verification-primary { width: 100%; min-height: 43px; border-radius: 10px; background: #2159ac; color: #fff; font-size: 14px; font-weight: 650; }
.verification-record { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; border-top: 1px solid #e7edf3; font-size: 14px; }
.verification-record-actions { justify-content: flex-start; gap: 8px; }
.verification-status { padding: 3px 8px; border-radius: 999px; background: #eaf0f8; color: #435871; font-size: 12px; }
.verification-status.pending { background: #fff2d7; color: #6c4c0c; }
.verification-status.approved { background: #e4f4ec; color: #216746; }
.verification-status.rejected { background: #f9e7e5; color: #a32820; }
.verification-mask { position: fixed; inset: 0; z-index: 200; display: flex; align-items: center; justify-content: center; padding: 16px; background: #172637a8; }
.verification-contact { width: 320px; max-width: 100%; }
@media (max-width: 319px) {
  .verification-slots { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
.verification-preview-actions { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 16px; }
.verification-preview-message { display: flex; flex-direction: column; align-items: center; gap: 10px; }
@media (max-width: 350px) { .verification-screen { padding-inline: 10px; } .verification-fields { grid-template-columns: 1fr; } }
</style>
