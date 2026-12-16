<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { session } from '../../../../features/identity/session'
import CustomerContactSession from '../../../../features/operations/CustomerContactSession.vue'
import { readLocalFile } from '../../../../shared/local-files'
import { verifications, type Application, type Business, type Kind, type Material, type Purpose, type Qualification } from './api/client'

const materialNames = { student: '学生证明', license: '营业执照', portrait: '身份证人像面', emblem: '身份证国徽面' }
const statusNames = { pending: '待审核', approved: '已通过', rejected: '已驳回', withdrawn: '已撤回' }
const merchantPurposes = ['license', 'portrait', 'emblem'] as const
const types = ['student', 'merchant'] as const
const kind = ref<Kind>('student')
const policy = ref<Awaited<ReturnType<typeof verifications.policy>>>()
const contacts = shallowRef<InstanceType<typeof CustomerContactSession>>()
const rows = ref<Application[]>([])
const qualifications = ref<Qualification[]>([])
const materials = ref<(Material & { path: string })[]>([])
const studentNumber = ref('')
const business = ref<Business>({ subject: 'enterprise', name: '', tax_number: '', address: '', scope: '' })
const busy = ref(false)
const error = ref('')
const page = ref(1)
const hasMore = ref(false)
const pending = ref<Application>()
let lifetime = 0

const qualification = computed(() => qualifications.value.find(item => item.kind === kind.value))
const label = (value: Kind) => value === 'student' ? '学生认证' : '商家认证'
const date = (value: string) => new Date(value).toLocaleString()
const canApply = computed(() => !!policy.value && !pending.value && (kind.value === 'merchant' || !qualification.value))

function loadContacts() {
  const school = session.user?.bound_school_id
  if (school) void contacts.value?.show({ state: 'ready', school })
}

function preview(path: string) {
  uni.previewImage({ urls: [path] })
}

function resetForm() {
  materials.value = []
  studentNumber.value = ''
  business.value = { subject: 'enterprise', name: '', tax_number: '', address: '', scope: '' }
}

async function list(turn: number, next = 1) {
  const result = await verifications.own(next)
  const active = await verifications.pending(kind.value)
  if (turn !== lifetime) return
  rows.value = next === 1 ? result.items : [...rows.value, ...result.items]
  qualifications.value = result.qualifications
  pending.value = active
  page.value = next
  hasMore.value = !!result.page?.has_more
}

function run(action: (turn: number) => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  const turn = lifetime
  void action(turn).catch(failure => {
    if (turn === lifetime) error.value = failure instanceof Error ? failure.message : '操作失败，请重试'
  }).finally(() => { if (turn === lifetime) busy.value = false })
}

function load() {
  run(async turn => {
    const result = await verifications.policy()
    if (turn !== lifetime) return
    policy.value = result
    await list(turn)
  })
}

function show() {
  loadContacts()
  load()
}

function switchKind(value: Kind) {
  if (kind.value === value || busy.value) return
  kind.value = value
  resetForm()
  run(list)
}

function upload(purpose: Purpose) {
  run(async turn => {
    const chosen = await uni.chooseImage({ count: 1 })
    const path = chosen.tempFilePaths[0]
    if (!path || turn !== lifetime) return
    const bytes = await readLocalFile(path)
    if (turn !== lifetime) return
    if (policy.value && bytes.byteLength > policy.value.max_image_bytes) throw new Error('图片超过大小限制')
    const uploaded = await verifications.upload(purpose, bytes)
    if (turn !== lifetime) return
    if (purpose !== 'student') materials.value = materials.value.filter(item => item.purpose !== purpose)
    materials.value.push({ ...uploaded, path })
  })
}

function submit() {
  run(async turn => {
    const first = materials.value[0]
    if (!first || (kind.value === 'merchant' && materials.value.length !== 3)) throw new Error('请上传全部必需材料')
    if (kind.value === 'student' && !studentNumber.value.trim()) throw new Error('请填写本人学号')
    if (kind.value === 'merchant' && [business.value.name, business.value.tax_number, business.value.address, business.value.scope].some(value => !value.trim())) throw new Error('请按营业执照填写全部信息')
    await verifications.submit({ id: first.id, kind: kind.value, materials: materials.value.map(item => item.id), ...(kind.value === 'student' ? { student_number: studentNumber.value } : { business: business.value }) })
    if (turn !== lifetime) return
    resetForm()
    await list(turn)
  })
}

function cancel() {
  const current = qualification.value
  if (!current) return
  run(async turn => {
    const result = await uni.showModal({ title: '注销商家认证', content: '提交后将移除商家认证标识。' })
    if (!result.confirm || turn !== lifetime) return
    await verifications.cancel(current.id)
    if (turn === lifetime) await list(turn)
  })
}

function withdraw(item: Application) {
  run(async turn => {
    await verifications.withdraw(item)
    if (turn === lifetime) await list(turn)
  })
}

function hide() {
  contacts.value?.hide()
  lifetime += 1
  busy.value = false
  policy.value = undefined
  rows.value = []
  qualifications.value = []
  pending.value = undefined
  resetForm()
}

defineExpose({ show, refresh: show, hide })
</script>

<template>
  <view class="verification-screen">
    <view class="verification-tabs">
      <button v-for="type in types" :key="type" :class="{ 'verification-primary': type === kind }" size="mini" :disabled="busy" @tap="switchKind(type)">{{ label(type) }}</button>
    </view>
    <view v-if="error" class="verification-error" role="alert">{{ error }}</view>
    <button size="mini" :disabled="busy" @tap="load">刷新</button>
    <view v-if="qualification" class="verification-panel">
      <text>{{ label(kind) }}有效至 {{ date(qualification.expires_at) }}</text>
      <button v-if="kind === 'merchant'" size="mini" :disabled="busy" @tap="cancel">注销商家认证</button>
    </view>
    <view v-if="policy" class="verification-panel">
      <text>材料仅供本次身份审核。本人及平台授权审核人员可在允许期限内访问。未提交材料和结案材料按各自起算时间在三天内清理，材料及副本不归档或备份。</text>
      <text v-if="kind === 'student'">学号加密保存，用于同校查重和本人到期重新申请。未通过或撤回的申请在结案后三天内清理本次学号。</text>
    </view>
    <CustomerContactSession ref="contacts" @retry-prepare="loadContacts">
      <template #default="{ state }">
        <button v-if="state === 'ready'" size="mini" aria-label="查看平台客服二维码" @tap="contacts?.open('service')">联系平台客服</button>
        <button v-else-if="state === 'error'" size="mini" @tap="loadContacts">重新加载平台客服</button>
      </template>
    </CustomerContactSession>
    <view v-if="canApply" class="verification-panel">
      <template v-if="kind === 'student'">
        <text>学校发放学号后方可申请。至少一张图片须清晰显示本人学号。</text>
        <input v-model="studentNumber" class="verification-input" maxlength="64" placeholder="本人学号" />
        <button size="mini" :disabled="busy || materials.length >= (policy?.max_student_images ?? 0)" @tap="upload('student')">上传学生证明</button>
      </template>
      <template v-else>
        <view class="verification-tabs">
          <button size="mini" :class="{ 'verification-primary': business.subject === 'enterprise' }" @tap="business.subject = 'enterprise'">企业</button>
          <button size="mini" :class="{ 'verification-primary': business.subject === 'individual' }" @tap="business.subject = 'individual'">个体工商户</button>
        </view>
        <input v-model="business.name" class="verification-input" maxlength="200" placeholder="主体名称" />
        <input v-model="business.tax_number" class="verification-input" maxlength="64" placeholder="税号" />
        <input v-model="business.address" class="verification-input" maxlength="300" placeholder="营业地址" />
        <textarea v-model="business.scope" class="verification-input" maxlength="1000" auto-height placeholder="经营范围" />
        <text>请上传{{ business.subject === 'enterprise' ? '法定代表人' : '经营者' }}身份证双面。人像面保留姓名和人像，遮掩号码、住址、出生日期、性别和民族。国徽面保留国徽、证件名称和有效期，遮掩签发机关。</text>
        <view class="verification-tabs"><button v-for="purpose in merchantPurposes" :key="purpose" size="mini" :disabled="busy" @tap="upload(purpose)">上传{{ materialNames[purpose] }}</button></view>
      </template>
      <view v-for="material in materials" :key="material.id" class="verification-material">
        <image :src="material.path" mode="aspectFill" @tap="preview(material.path)" />
        <text>{{ materialNames[material.purpose] }}</text>
        <button size="mini" :disabled="busy" @tap="materials = materials.filter(item => item.id !== material.id)">移除</button>
      </view>
      <button class="verification-primary" :disabled="busy" @tap="submit">提交{{ label(kind) }}</button>
    </view>
    <view class="verification-panel">
      <text>申请记录</text>
      <text v-if="!rows.length">暂无申请</text>
      <view v-for="item in rows" :key="item.id" class="verification-record">
        <text>{{ label(item.kind) }} · {{ statusNames[item.status] }}</text>
        <text>{{ date(item.submitted_at) }}</text>
        <text v-if="item.status === 'pending'">审核截止 {{ date(item.deadline) }}</text>
        <text v-if="item.reason">{{ item.reason }}</text>
        <button v-if="item.status === 'pending'" size="mini" :disabled="busy" @tap="withdraw(item)">撤回</button>
      </view>
      <button v-if="hasMore" size="mini" :disabled="busy" @tap="run(turn => list(turn, page + 1))">加载更多</button>
    </view>
  </view>
</template>

<style scoped>
.verification-screen { display: flex; flex-direction: column; gap: 20rpx; padding: 24rpx; }
.verification-panel { display: flex; flex-direction: column; gap: 18rpx; padding: 24rpx; border: 1px solid #dde5ee; border-radius: 20rpx; background: #fff; color: #23344b; }
.verification-tabs, .verification-material { display: flex; flex-wrap: wrap; align-items: center; gap: 12rpx; }
.verification-input { width: auto; box-sizing: border-box; min-height: 72rpx; padding: 14rpx; border: 1px solid #dde5ee; border-radius: 12rpx; }
.verification-material image { width: 84rpx; height: 84rpx; border-radius: 10rpx; }
.verification-record { display: flex; flex-direction: column; gap: 8rpx; padding: 14rpx 0; border-top: 1px solid #e7edf3; }
.verification-error { color: #a32820; }
.verification-primary { color: #fff; background: #2358aa; }
</style>
