<script setup lang="ts">
import { computed, ref } from 'vue'
import { ApiError, identityApi, type CancellationChallenge, type CancellationInput, type CancellationReceipt } from './api'
import { credentials } from '../../app/credentials'
import { session } from './session'
import { canClearCancellationAccount, createCancellationFlow } from './cancellation-flow'

const KEY = 'linjian:miniapp:cancellation:v1'
const busy = ref(false), error = ref(''), confirmation = ref(''), acknowledged = ref(false)
const challenge = ref<CancellationChallenge>(), receipt = ref<CancellationReceipt>()
let pending: CancellationInput | undefined
let accountScope = credentials.bundle?.user.id ?? session.user?.id ?? ''
try {
  const saved = uni.getStorageSync(KEY)
  if (saved?.expiresAt > Date.now() && typeof saved?.input?.challenge === 'string' && /^[0-9a-f]{64}$/i.test(saved.input.challenge) && canClearCancellationAccount(saved.accountScope ?? '', accountScope)) {
    pending = saved.input
    accountScope = saved.accountScope ?? ''
  }
  else uni.removeStorageSync(KEY)
} catch { error.value = '无法读取注销回执，请检查本地存储后重试' }
const recovering = ref(!!pending)
const canSubmit = computed(() => !!challenge.value && acknowledged.value && confirmation.value.trim() === '确认注销' && !busy.value && !recovering.value)
function clearAccount() {
  if (!canClearCancellationAccount(accountScope, credentials.bundle?.user.id ?? session.user?.id ?? '')) return
  const failures: unknown[] = []
  try { credentials.clear() } catch (failure) { failures.push(failure) }
  session.user = null
  session.ready = true
  session.state = 'guest'
  try {
    for (const key of uni.getStorageInfoSync().keys)
      if (key.startsWith('linjian:') && key !== KEY) uni.removeStorageSync(key)
  } catch (failure) { failures.push(failure) }
  if (failures.length) error.value = '账号注销已生效，但本地缓存未完全清理，请清理小程序存储'
}
const flow = createCancellationFlow({
  submit: identityApi.cancelAccount, status: identityApi.cancellationStatus, clearAccount,
  persist: input => uni.setStorageSync(KEY, { input, accountScope, expiresAt: Date.now() + 24 * 60 * 60_000 }),
})
function backToLogin() { void uni.reLaunch({ url: '/pages/user/login' }) }
async function verify() {
  busy.value = true; error.value = ''
  try {
    const login = await uni.login({ provider: 'weixin' })
    if (!login.code) throw new Error('微信未返回有效凭据，请重试')
    challenge.value = await identityApi.cancellationChallenge(login.code)
  } catch (failure) { error.value = failure instanceof Error ? failure.message : '本人验证失败' }
  finally { busy.value = false }
}
async function submit() {
  if (!canSubmit.value || !challenge.value) return
  busy.value = true; error.value = ''
  accountScope = credentials.bundle?.user.id ?? session.user?.id ?? ''
  pending = {
    challenge: challenge.value.challenge,
    request_key: 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
      const random = Math.floor(Math.random() * 16)
      return (character === 'x' ? random : (random & 3) | 8).toString(16)
    }),
    confirmation_text: confirmation.value.trim(), notice_version: challenge.value.notice_version,
  }
  recovering.value = true
  try { receipt.value = await flow.submit(pending) }
  catch (failure) {
    if (failure instanceof ApiError && [400, 401, 403, 404].includes(failure.status)) {
      recovering.value = false
      pending = undefined
      challenge.value = undefined
      try { uni.removeStorageSync(KEY) } catch { error.value = '无法清理失效的本地回执，请检查小程序存储' }
      error.value = `${failure.message}；请求未被接受，请重新核验或联系平台`
    } else error.value = `${failure instanceof Error ? failure.message : '提交结果未知'}；请查询结果，不要重复注册`
  }
  finally { busy.value = false }
}
async function recover(retry = false) {
  if (!pending || busy.value) return
  busy.value = true; error.value = ''
  try { receipt.value = retry ? await flow.submit(pending) : await flow.recover(pending.challenge) }
  catch (failure) { error.value = failure instanceof Error ? failure.message : '暂时无法查询，请稍后重试' }
  finally { busy.value = false }
}
</script>
<template>
  <view class="page compact-page">
    <view class="card menu">
      <text class="heading">永久注销账号</text>
      <template v-if="receipt">
        <text>旧账号注销已生效，无法恢复。全部设备的登录资格已撤销。</text>
        <text v-if="receipt.state === 'closing'">资料正在清理，微信绑定释放后才可重新注册。</text>
        <text v-else>微信和学校绑定已解除，再次使用需要重新注册和重新绑定。</text>
        <text v-if="receipt.phase === 'manual_review'">历史内容及必要记录仍在隐私复核中，不代表所有副本已完成删除或匿名化。</text>
        <text>被封禁的微信身份仍然禁止重新注册。</text>
        <button :disabled="busy" @tap="recover()">刷新处理结果</button>
        <button @tap="backToLogin">返回登录</button>
      </template>
      <template v-else-if="recovering">
        <text>上次注销结果待确认，请先查询。原请求可安全重试，不会重复注销。</text>
        <button :loading="busy" :disabled="busy" @tap="recover()">查询注销结果</button>
        <button :disabled="busy" @tap="recover(true)">使用原请求重试</button>
      </template>
      <template v-else>
        <text>注销不可恢复。所有设备将退出，微信与学校绑定会在安全清理后解除。重新使用需重新注册、确认协议、绑定学校并重新授权手机号，不继承旧帖管理权。</text>
        <text>历史讨论结构不会无差别删除，作者显示“账号已注销”。涉及个人信息的正文和附件会限制展示并复核处理；依法留存和外部副本处理会单独记录。</text>
        <text>封禁账号可以注销，但同一微信身份仍禁止重新注册。普通退出登录不等于永久注销。</text>
        <button :loading="busy" :disabled="busy" @tap="verify">{{ challenge ? '重新验证本人' : '验证当前微信身份' }}</button>
        <label @tap="acknowledged = !acknowledged"><checkbox :checked="acknowledged" />我已阅读并理解不可恢复的后果</label>
        <input v-model="confirmation" placeholder="请输入：确认注销" :disabled="busy" />
        <button :disabled="!canSubmit" :loading="busy" @tap="submit">永久注销当前账号</button>
      </template>
      <text v-if="error" class="error">{{ error }}</text>
      <text class="muted">若微信本人验证不可用或账号需人工办理，请通过登录页的账号帮助联系平台；无需先解封或新增手机号。</text>
      <button open-type="contact">联系平台申诉或申请人工办理</button>
    </view>
  </view>
</template>
