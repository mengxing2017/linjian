<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { ApiError, identityApi, type CancellationChallenge } from '../../../../features/identity/api'
import { credentials } from '../../../../app/credentials'
import { wechatLoginCode } from '../../../../app/wechat-login'
import { restoreSession, session } from '../../../../features/identity/session'
import { schoolContext } from '../../../../features/school-context/context'
import { cancellationAccount } from './cancellation-account'
import { cancellationKey, readCancellation, saveCancellation } from '../../../../features/identity/cancellation-record'
const emit = defineEmits<{ submission: [value: boolean] }>()
const pendingResult = ref(false)
const busy = ref(false), error = ref(''), confirmation = ref(''), acknowledged = ref(false)
const challenge = ref<CancellationChallenge>()
let expiresAt = 0, timer: ReturnType<typeof setTimeout> | undefined
let verifiedAccount = '', verifiedRevision = -1, generation = 0, visible = true
function reset() {
  generation++; challenge.value = undefined; acknowledged.value = false; confirmation.value = ''
  if (timer) globalThis.clearTimeout(timer)
}
function current(turn: number, account: string, revision: number) {
  return visible && generation === turn && account === cancellationAccount() && revision === credentials.revision
}
const canSubmit = computed(() => !pendingResult.value && !!challenge.value && acknowledged.value && confirmation.value.trim() === '确认注销' && !busy.value)
async function verify() {
  if (busy.value) return
  reset(); busy.value = true; error.value = ''
  const turn = generation, account = cancellationAccount(), revision = credentials.revision
  try {
    await restoreSession(true)
    if (!current(turn, account, revision) || session.state !== 'authenticated') return
    const code = await wechatLoginCode()
    if (!current(turn, account, revision)) return
    const value = await identityApi.cancellationChallenge(code)
    if (!current(turn, account, revision)) return
    verifiedAccount = account; verifiedRevision = revision
    expiresAt = Date.now() + value.expires_in * 1000
    challenge.value = value
    timer = globalThis.setTimeout(() => { reset(); error.value = '本人验证已过期，请重新验证' }, value.expires_in * 1000)
  } catch (failure) { if (current(turn, account, revision)) error.value = failure instanceof Error ? failure.message : '本人验证失败' }
  finally { busy.value = false }
}
async function result() {
  try { await uni.reLaunch({ url: '/pages/user/cancellationResult' }) }
  catch { error.value = '结果页未能打开，请重试查询'; busy.value = false }
}
async function submit() {
  if (!canSubmit.value || !challenge.value) return
  if (Date.now() >= expiresAt || !current(generation, verifiedAccount, verifiedRevision)) { reset(); return }
  busy.value = true; error.value = ''
  const turn = generation
  try {
    await restoreSession(true)
    if (!current(turn, verifiedAccount, verifiedRevision) || session.state !== 'authenticated') { reset(); return }
    const record = {
      accountScope: verifiedAccount, expiresAt: Date.now() + 24 * 60 * 60_000, autoResume: true,
      input: {
        challenge: challenge.value!.challenge, request_key: 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
          const random = Math.floor(Math.random() * 16)
          return (character === 'x' ? random : (random & 3) | 8).toString(16)
        }),
        confirmation_text: confirmation.value.trim(), notice_version: challenge.value!.notice_version,
      },
    }
    saveCancellation(record)
    pendingResult.value = true
    emit('submission', true)
    try {
      const receipt = await identityApi.cancelAccount(record.input)
      if (cancellationAccount() && cancellationAccount() !== record.accountScope) { emit('submission', false); return }
      if (readCancellation('')?.input.challenge === record.input.challenge) saveCancellation({ ...record, receipt })
    } catch (failure) {
      if (failure instanceof ApiError && [400, 401, 403, 404].includes(failure.status)) {
        if (readCancellation('')?.input.challenge === record.input.challenge) uni.removeStorageSync(cancellationKey)
        pendingResult.value = false
        reset(); emit('submission', false)
        throw failure
      }
      // A lost response may follow a committed transaction. Only query from now on.
    }
    if (!visible || (cancellationAccount() && cancellationAccount() !== record.accountScope)) { emit('submission', false); return }
    await result()
  } catch (failure) { error.value = failure instanceof Error ? failure.message : '提交失败，请重新核验或联系平台' }
  finally { busy.value = false }
}
function show() {
  visible = true; reset()
  try { if (readCancellation(cancellationAccount())) { pendingResult.value = true; emit('submission', true); void result() } }
  catch { error.value = '无法读取注销回执，请检查本地存储后重试' }
}
function hide() { visible = false; reset() }
onUnmounted(hide)
defineExpose({ show, hide })
</script>
<template>
  <view class="page compact-page">
    <view class="card menu lj-control-stack">
      <template v-if="!pendingResult">
      <text>当前账号：{{ session.user?.display_name }}<text v-if="schoolContext.school?.name"> · {{ schoolContext.school.name }}</text></text>
      <text>注销不可恢复。所有设备将退出，微信与学校绑定会在安全清理后解除。重新使用需重新注册、确认协议、绑定学校并重新授权手机号，不继承旧帖管理权。</text>
      <text>历史讨论结构不会无差别删除，作者显示“账号已注销”。涉及个人信息的正文和附件会限制展示并复核处理；依法留存和外部副本处理会单独记录。</text>
      <text>普通退出登录不等于永久注销。无法登录或被封禁的账号请联系平台人工受理，微信注册禁令不会因注销解除。</text>
      <button class="lj-button--multiline" :loading="busy" :disabled="busy" @tap="verify">{{ challenge ? '重新验证本人' : '验证当前微信身份' }}</button>
      <label @tap="!busy && (acknowledged = !acknowledged)"><checkbox :checked="acknowledged" :disabled="busy" />我已阅读并理解<text class="lj-required-label">不可恢复的后果<text class="lj-required-mark" aria-hidden="true">*</text></text></label>
      <view><text class="lj-required-label">最终确认词<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <view class="input lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" v-model="confirmation" aria-label="最终确认词" aria-required="true" placeholder="请输入：确认注销" :disabled="busy" /></view>
      <button :disabled="!canSubmit" :loading="busy" @tap="submit">永久注销当前账号</button>
      </template>
      <button v-else :disabled="busy" @tap="result">查询已提交的注销结果</button>
      <text v-if="error" class="error">{{ error }}</text>
      <button open-type="contact">联系平台申诉或申请人工办理</button>
    </view>
  </view>
</template>
