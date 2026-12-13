<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { credentials } from '../../../../app/credentials'
import { identityApi, type CancellationReceipt } from '../../../../features/identity/api'
import { cancellationAccount, clearCancellationAccount } from './cancellation-account'
import { readCancellation, saveCancellation } from '../../../../features/identity/cancellation-record'
const busy = ref(false), error = ref(''), receipt = ref<CancellationReceipt>(), copyError = ref('')
let generation = 0, accountScope = ''
let expiry: ReturnType<typeof setTimeout> | undefined
function hide() {
  globalThis.clearTimeout(expiry)
  generation++; receipt.value = undefined; busy.value = false; copyError.value = ''
}
const stop = credentials.subscribe(() => {
  if (cancellationAccount() && cancellationAccount() !== accountScope) {
    hide()
    error.value = '账号已切换，旧账号的注销结果已隐藏'
  }
})
onUnmounted(() => { hide(); stop() })
async function show() {
  globalThis.clearTimeout(expiry)
  const turn = ++generation
  busy.value = true; error.value = ''; receipt.value = undefined; copyError.value = ''
  try {
    const record = readCancellation(cancellationAccount())
    if (!record) { error.value = '没有可查询的注销记录，或查询凭据已过期，请联系平台'; return }
    accountScope = record.accountScope
    expiry = setTimeout(() => {
      if (turn !== generation) return
      hide()
      error.value = '回执查询凭据已过期，请联系平台。'
    }, Math.max(0, record.expiresAt - Date.now()))
    receipt.value = record.receipt
    if (record.receipt) {
      try { clearCancellationAccount(record.accountScope) }
      catch (failure) { error.value = failure instanceof Error ? failure.message : '本地缓存清理失败' }
    }
    const value = await identityApi.cancellationStatus(record.input.challenge)
    if (turn !== generation || (cancellationAccount() && cancellationAccount() !== record.accountScope)) return
    receipt.value = value
    if (readCancellation('')?.input.challenge === record.input.challenge) saveCancellation({ ...record, receipt: value })
    clearCancellationAccount(record.accountScope)
  } catch (failure) {
    if (turn === generation) error.value = `${failure instanceof Error ? failure.message : '暂时无法查询'}；结果尚未确认时请勿重复申请，可稍后查询或联系平台`
  } finally { if (turn === generation) busy.value = false }
}
function copyReceipt() {
  const current = receipt.value
  if (!current) return
  const record = readCancellation(cancellationAccount())
  if (record?.accountScope !== accountScope || record.receipt?.id !== current.id) {
    hide()
    error.value = '回执已不可用，请重新查询或联系平台。'
    return
  }
  const turn = generation
  copyError.value = ''
  uni.setClipboardData({ data: current.id, fail: () => {
    if (turn === generation) copyError.value = '复制失败，请手动抄录回执编号。'
  } })
}
async function backToLogin() {
  try {
    const record = readCancellation(cancellationAccount())
    if (record) saveCancellation({ ...record, autoResume: false })
    await uni.reLaunch({ url: '/pages/user/login' })
  } catch { error.value = '无法返回登录，请检查本地存储后重试' }
}
defineExpose({ show, hide })
</script>
<template>
  <view class="page compact-page"><view class="card menu lj-control-stack">
    <template v-if="receipt">
      <text selectable>注销回执编号：{{ receipt.id }}</text>
      <button :disabled="busy" @tap="copyReceipt">复制回执编号</button>
      <text v-if="copyError">{{ copyError }}</text>
      <text>旧账号注销已生效，无法恢复。全部设备的登录资格已撤销。</text>
      <text v-if="receipt.state === 'closing'">资料正在清理，微信绑定释放后才可重新注册。</text>
      <text v-else>微信和学校绑定已解除，再次使用需要重新注册和重新绑定。</text>
      <text v-if="receipt.phase === 'manual_review'">历史内容及必要记录仍在隐私复核中，不代表所有副本已完成删除或匿名化。</text>
      <text>被封禁的微信身份仍然禁止重新注册。</text>
    </template>
    <text v-else>本页仅查询既有注销结果，不提交新的注销申请。</text>
    <text v-if="error" class="error">{{ error }}</text>
    <button :loading="busy" :disabled="busy" @tap="show">查询处理结果</button>
    <button :disabled="busy" @tap="backToLogin">返回登录</button>
    <button open-type="contact">联系平台申诉或申请人工办理</button>
  </view></view>
</template>
