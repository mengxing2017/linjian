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
const operation = ref<'verify' | 'submit' | 'result'>()
const busy = computed(() => !!operation.value)
const error = ref(''), confirmation = ref(''), acknowledged = ref(false), detailsOpen = ref(false)
const challenge = ref<CancellationChallenge>()
const showingResult = computed(() => pendingResult.value && (operation.value !== 'submit' || !challenge.value))
const nickname = computed(() => session.user?.display_name || '校园成员')
const initial = computed(() => Array.from(nickname.value)[0])
const impacts = [
  '所有设备将退出，微信与学校绑定会在安全清理后解除。',
  '历史讨论不会全部删除，作者将显示为「账号已注销」。',
  '再次使用需重新入驻，不继承旧帖管理权。',
]
const details = [
  '涉及个人信息的正文和附件会限制展示并复核。依法留存与外部副本处理会单独记录。',
  '再次使用需确认协议、绑定学校；使用需手机号认证的功能时，须重新授权。普通退出登录不会注销账号；微信注册禁令也不会因注销解除。',
  '无法登录或账号受限时，可联系平台申请人工办理或申诉。',
]
let expiresAt = 0, timer: ReturnType<typeof setTimeout> | undefined
let verifiedAccount = '', verifiedRevision = -1, generation = 0, visible = true
let pendingAccount = ''
function stopExpiry() {
  if (timer !== undefined) globalThis.clearTimeout(timer)
  timer = undefined
}
function reset() {
  generation++; challenge.value = undefined; acknowledged.value = false; confirmation.value = ''
  detailsOpen.value = false
  stopExpiry()
}
function current(turn: number, account: string, revision: number) {
  return visible && generation === turn && account === cancellationAccount() && revision === credentials.revision
}
const canSubmit = computed(() => !pendingResult.value && !!challenge.value && acknowledged.value && confirmation.value.trim() === '确认注销' && !busy.value)
function expire() { reset(); error.value = '本人验证已过期，请重新验证' }
function review() { if (!busy.value && !pendingResult.value) { reset(); error.value = '' } }
function acknowledge(event: { detail: { value: string[] } }) {
  if (!busy.value && challenge.value) acknowledged.value = event.detail.value.includes('acknowledged')
}
async function verify() {
  if (!visible || busy.value || pendingResult.value) return
  reset(); operation.value = 'verify'; error.value = ''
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
    timer = globalThis.setTimeout(expire, value.expires_in * 1000)
  } catch (failure) { if (current(turn, account, revision)) error.value = failure instanceof Error ? failure.message : '本人验证失败' }
  finally { operation.value = undefined }
}
async function openResult() {
  const account = pendingAccount
  operation.value = 'result'
  try { await uni.reLaunch({ url: '/pages/user/cancellationResult' }) }
  catch { if (visible && pendingResult.value && pendingAccount === account) error.value = '结果页未能打开，请重试查询' }
  finally { operation.value = undefined }
}
function queryResult() {
  if (!visible || busy.value || !pendingResult.value) return
  error.value = ''
  return openResult()
}
async function submit() {
  if (!canSubmit.value || !challenge.value) return
  if (!current(generation, verifiedAccount, verifiedRevision)) { reset(); return }
  if (Date.now() >= expiresAt) { expire(); return }
  operation.value = 'submit'; error.value = ''
  const turn = generation
  const account = verifiedAccount, revision = verifiedRevision, verification = challenge.value
  try {
    await restoreSession(true)
    if (!current(turn, account, revision)) return
    if (session.state !== 'authenticated') { reset(); return }
    if (Date.now() >= expiresAt) { expire(); return }
    const record = {
      accountScope: account, expiresAt: Date.now() + 24 * 60 * 60_000, autoResume: true,
      input: {
        challenge: verification.challenge, request_key: 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, character => {
          const random = Math.floor(Math.random() * 16)
          return (character === 'x' ? random : (random & 3) | 8).toString(16)
        }),
        confirmation_text: confirmation.value.trim(), notice_version: verification.notice_version,
      },
    }
    saveCancellation(record)
    stopExpiry()
    pendingAccount = account
    pendingResult.value = true
    emit('submission', true)
    try {
      const receipt = await identityApi.cancelAccount(record.input)
      if (cancellationAccount() && cancellationAccount() !== record.accountScope) { emit('submission', false); return }
      if (readCancellation('')?.input.challenge === record.input.challenge) saveCancellation({ ...record, receipt })
    } catch (failure) {
      if (failure instanceof ApiError && [400, 401, 403, 404].includes(failure.status)) {
        if (readCancellation('')?.input.challenge === record.input.challenge) uni.removeStorageSync(cancellationKey)
        if (pendingAccount === account) {
          pendingAccount = ''; pendingResult.value = false
          if (current(turn, account, revision)) error.value = failure.message
          reset(); emit('submission', false)
        }
        return
      }
      // A lost response may follow a committed transaction. Only query from now on.
    }
    if (!visible || (cancellationAccount() && cancellationAccount() !== record.accountScope)) { emit('submission', false); return }
    await openResult()
  } catch (failure) {
    if (current(turn, account, revision)) error.value = failure instanceof Error ? failure.message : '提交失败，请重新核验或联系平台'
  } finally { operation.value = undefined }
}
function show() {
  visible = true; reset(); error.value = ''
  try {
    const record = readCancellation(cancellationAccount())
    if (record) { pendingAccount = record.accountScope; pendingResult.value = true; emit('submission', true); void queryResult() }
  }
  catch { error.value = '无法读取注销回执，请检查本地存储后重试' }
}
function hide() { visible = false; reset() }
const stopCredentials = credentials.subscribe(() => {
  reset(); error.value = ''
  const account = cancellationAccount()
  if (pendingResult.value && account && account !== pendingAccount) {
    pendingAccount = ''; pendingResult.value = false; emit('submission', false)
  }
})
onUnmounted(() => { hide(); stopCredentials() })
defineExpose({ show, hide })
</script>
<template>
  <view class="cancel-page">
    <view class="cancel-content">
      <view v-if="!showingResult" class="cancel-steps" aria-label="注销步骤">
        <text class="cancel-step" :class="{ 'cancel-step-active': !challenge }" :aria-current="!challenge ? 'step' : undefined">01 了解后果</text>
        <text class="cancel-step" :class="{ 'cancel-step-active': challenge }" :aria-current="challenge ? 'step' : undefined">02 最终确认</text>
      </view>
      <view class="cancel-hero">
        <text class="cancel-icon" aria-hidden="true">!</text>
        <view class="cancel-copy">
          <text class="cancel-heading">{{ showingResult ? '查询注销结果' : challenge ? '确认永久注销' : '注销后无法恢复' }}</text>
          <text class="cancel-note">{{ showingResult ? '最终状态以查询结果为准。' : challenge ? '核对账号后，完成下方两项确认。' : '验证微信身份不会立即注销账号。' }}</text>
        </view>
      </view>
      <view v-if="showingResult" class="cancel-card">
        <text class="cancel-title">注销状态待确认</text>
        <text class="cancel-note">暂不能确认最终状态，请勿重复提交。</text>
      </view>
      <template v-else>
        <view class="cancel-card cancel-account">
          <text class="cancel-avatar" aria-hidden="true">{{ initial }}</text>
          <view class="cancel-copy">
            <text class="cancel-name">{{ nickname }}</text>
            <text class="cancel-note">当前账号<text v-if="schoolContext.school?.name"> · {{ schoolContext.school.name }}</text></text>
          </view>
        </view>
        <view v-if="!challenge" class="cancel-card">
          <text class="cancel-title">注销后会发生什么</text>
          <view class="cancel-impact">
            <text v-for="impact in impacts" :key="impact" class="cancel-point">{{ impact }}</text>
          </view>
          <button class="cancel-disclosure lj-button--plain" :aria-expanded="detailsOpen" @tap="detailsOpen = !detailsOpen">
            <text>查看数据处理与人工办理说明</text><text class="cancel-disclosure-mark" aria-hidden="true">{{ detailsOpen ? '−' : '+' }}</text>
          </button>
          <view v-if="detailsOpen" class="cancel-details">
            <text v-for="detail in details" :key="detail">{{ detail }}</text>
          </view>
        </view>
        <template v-else>
          <view class="cancel-card cancel-verified"><text aria-hidden="true">✓</text> 已验证当前微信身份</view>
          <view class="cancel-card cancel-form">
            <checkbox-group @change="acknowledge">
              <label class="cancel-check"><checkbox value="acknowledged" color="#9d303d" :checked="acknowledged" :disabled="busy" /><text>我已阅读并理解注销后无法恢复</text></label>
            </checkbox-group>
            <view>
              <text class="cancel-title cancel-field-label">最终确认词</text>
              <view class="input lj-field cancel-field"><input v-model="confirmation" class="lj-field__input cancel-input" placeholder-class="lj-placeholder" aria-label="最终确认词" aria-required="true" aria-describedby="cancel-phrase-help" placeholder="请输入：确认注销" :disabled="busy" /></view>
            </view>
            <text id="cancel-phrase-help" class="cancel-note">请手动输入「确认注销」，不要输入引号。</text>
          </view>
        </template>
      </template>
      <text v-if="error" class="cancel-error" role="alert">{{ error }}</text>
    </view>
    <view class="cancel-actions">
      <button v-if="showingResult" class="cancel-button cancel-primary" :disabled="busy" @tap="queryResult">{{ operation === 'result' ? '正在查询…' : '查询注销结果' }}</button>
      <template v-else-if="challenge">
        <button class="cancel-button cancel-primary cancel-danger" :disabled="!canSubmit" @tap="submit">{{ operation === 'submit' ? '正在提交…' : '永久注销此账号' }}</button>
        <button class="cancel-button cancel-secondary" :disabled="busy" @tap="review">返回查看注销后果</button>
      </template>
      <button v-else class="cancel-button cancel-primary" :disabled="busy" @tap="verify">{{ operation === 'verify' ? '正在验证…' : error ? '重新验证微信身份' : '验证微信身份' }}</button>
      <button class="cancel-button cancel-contact" open-type="contact">联系平台申请人工办理</button>
    </view>
  </view>
</template>
<style scoped>
.cancel-page { --cancel-ink: #241f24; --cancel-muted: #645a63; --cancel-danger: #9d303d; --cancel-border: #eadfe4; box-sizing: border-box; min-height: 100vh; display: flex; flex-direction: column; padding: 18px 16px calc(12px + env(safe-area-inset-bottom)); background: #f9f6f7; color: var(--cancel-ink); }
.cancel-content, .cancel-impact, .cancel-details, .cancel-form { display: flex; flex-direction: column; min-width: 0; }
.cancel-content { gap: 12px; }
.cancel-steps { display: flex; gap: 8px; }
.cancel-step { flex: 1; padding-bottom: 7px; border-bottom: 3px solid var(--cancel-border); color: var(--cancel-muted); font-size: 12px; font-weight: 700; }
.cancel-step-active { color: var(--cancel-danger); border-color: var(--cancel-danger); }
.cancel-hero, .cancel-account { display: flex; align-items: center; gap: 10px; }
.cancel-icon, .cancel-avatar { flex: none; display: flex; align-items: center; justify-content: center; font-weight: 700; }
.cancel-icon { width: 42px; height: 42px; border-radius: 13px; background: #f6e2e6; color: var(--cancel-danger); font-size: 23px; }
.cancel-avatar { width: 38px; height: 38px; border-radius: 50%; background: #eae3ef; color: #54445f; }
.cancel-copy { min-width: 0; flex: 1; }
.cancel-heading, .cancel-name, .cancel-note, .cancel-title, .cancel-error { display: block; overflow-wrap: anywhere; }
.cancel-heading { font-size: 23px; line-height: 1.25; font-weight: 700; margin-bottom: 3px; }
.cancel-name { font-size: 14px; font-weight: 700; }
.cancel-note { color: var(--cancel-muted); font-size: 12px; line-height: 1.55; }
.cancel-card { min-width: 0; padding: 12px 13px; border: 1px solid var(--cancel-border); border-radius: 15px; background: #fff; }
.cancel-title { font-size: 15px; font-weight: 700; margin-bottom: 6px; }
.cancel-impact, .cancel-details { gap: 6px; font-size: 13px; line-height: 1.55; }
.cancel-point { position: relative; padding-left: 12px; overflow-wrap: anywhere; }
.cancel-point::before { content: ''; position: absolute; left: 0; top: .64em; width: 4px; height: 4px; border-radius: 50%; background: var(--cancel-danger); }
.cancel-page .cancel-disclosure { display: flex; justify-content: space-between; align-items: center; gap: 8px; width: 100%; min-height: 44px; margin: 8px 0 0; padding: 0; border-radius: 0; border: 0; border-top: 1px solid var(--cancel-border); background: transparent; box-shadow: none; color: var(--cancel-danger); font-size: 13px; text-align: left; white-space: normal; }
.cancel-disclosure-mark { flex: none; font-size: 18px; }
.cancel-details { padding-bottom: 4px; color: var(--cancel-muted); }
.cancel-verified { color: #2b624d; background: #ecf5ee; border-color: #d6eadf; font-size: 13px; font-weight: 700; }
.cancel-form { gap: 8px; }
.cancel-check { display: flex; min-height: 44px; align-items: center; gap: 5px; font-size: 14px; font-weight: 600; }
.cancel-field-label { font-size: 14px; }
.cancel-page .cancel-field { margin: 0; min-height: 46px; background: #fcfafb; border-color: #cdbec6; }
.cancel-page .cancel-input { font-size: 16px; }
.cancel-error { padding: 9px 11px; border-radius: 9px; background: #fae8ec; color: #892536; font-size: 13px; }
.cancel-actions { display: flex; flex-direction: column; gap: 4px; margin-top: auto; padding-top: 16px; }
.cancel-page .cancel-button { width: 100%; min-height: 46px; margin: 0; padding: 8px 12px; border: 1px solid transparent; border-radius: 10px; box-shadow: none; font-size: 15px; font-weight: 700; line-height: 1.4; white-space: normal; }
.cancel-page .cancel-button::after, .cancel-page .cancel-disclosure::after { border: 0; }
.cancel-page .cancel-primary { background: #2d2630; color: #fff; }
.cancel-page .cancel-danger { background: var(--cancel-danger); }
.cancel-page .cancel-primary[disabled] { background: #e9e0e5; color: #615660; opacity: 1; }
.cancel-page .cancel-secondary { background: transparent; border-color: #cfbfc8; color: var(--cancel-ink); }
.cancel-page .cancel-contact { min-height: 44px; background: transparent; color: #675368; font-size: 13px; }
</style>
