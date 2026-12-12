<script setup lang="ts">
import LoginShell from './LoginShell.vue'
import SiteBrand from '../site/SiteBrand.vue'
import { ref } from 'vue'
import { restoreSession, session } from '../../../../features/identity/session'
import { credentials } from '../../../../app/credentials'
import { form } from './onboarding-form'
import { resumeReturnTarget } from './resume-target'
import { loadSchool } from '../../../../features/school-context/context'
import { resumeCancellation } from '../../../../features/identity/cancellation-record'
const { progress, bound, busy, error } = form
let entry = 0
let checkingSession: Promise<void> | undefined
const checking = ref(!!credentials.token)
const entryError = ref('')
let entering: Promise<void> | undefined
function goHome() {
  if (entering) return entering
  const turn = entry
  const revision = credentials.revision
  entering = (async () => {
    checking.value = true
    entryError.value = ''
    try {
      if (!(await loadSchool())) throw new Error('学校暂不可用，请重试')
      if (turn !== entry || revision !== credentials.revision) return
      if (!(await resumeReturnTarget()) && turn === entry && revision === credentials.revision)
        await uni.reLaunch({ url: '/pages/tabs/home' })
    } catch (failure) {
      if (turn === entry && revision === credentials.revision)
        entryError.value = failure instanceof Error ? failure.message : '进入校园社区失败，请重试'
    } finally {
      if (turn === entry) checking.value = false
      entering = undefined
    }
  })()
  return entering
}
function withTimeout(operation: Promise<void>, milliseconds: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error('登录状态检查超时')), milliseconds)
    operation.then(
      () => { globalThis.clearTimeout(timer); resolve() },
      failure => { globalThis.clearTimeout(timer); reject(failure) },
    )
  })
}
function checkSession() {
  if (!checkingSession)
    checkingSession = (async () => {
      if (!credentials.token) { checking.value = false; return }
      checking.value = true
      entryError.value = ''
      try { await withTimeout(restoreSession(), 15000) }
      catch (failure) { entryError.value = failure instanceof Error ? failure.message : '登录状态检查失败，请重试' }
      finally { checking.value = false }
    })().finally(() => { checkingSession = undefined })
  return checkingSession
}
async function submit() {
  if (credentials.token) {
    await checkSession()
    if (session.ready && session.user?.bound_school_id) await goHome()
    return
  }
  await form.begin()
  if (session.user?.bound_school_id) return
  if (progress.value && !bound.value) await uni.redirectTo({ url: '/pages/user/onboarding' })
}
defineExpose({
  show: async () => {
    const turn = ++entry
    try {
      if (resumeCancellation(credentials.bundle?.user.id ?? session.user?.id ?? '')) {
        await uni.reLaunch({ url: '/pages/user/cancellationResult' })
        return
      }
    } catch { checking.value = false; entryError.value = '无法恢复注销查询，请检查本地存储后重试'; return }
    await checkSession()
    if (turn !== entry) return
    if (session.ready && session.user?.bound_school_id) {
      checking.value = true
      try { await goHome() } finally { checking.value = false }
      return
    }
    if (progress.value && !bound.value) await uni.redirectTo({ url: '/pages/user/onboarding' })
  },
  hide: () => { entry++ },
})
</script>
<template>
  <LoginShell>
  <view class="login">
    <template v-if="checking || (session.ready && session.user?.bound_school_id)">
      <SiteBrand />
      <text class="heading">{{ checking ? '正在检查登录状态' : '正在进入' }}</text>
      <text class="muted">{{ checking ? '请稍候…' : '正在进入校园社区…' }}</text>
      <text v-if="entryError || error" class="error">{{ entryError || error }}</text>
      <button v-if="!checking" class="primary lj-button--block" @tap="goHome">重试进入</button>
    </template>
    <template v-else>
      <SiteBrand />
      <text class="heading">欢迎来到校园社区</text>
      <text class="muted">使用微信身份登录，已入驻用户直接进入校园社区。</text>
      <text v-if="entryError || error || session.error" class="error">{{ entryError || error || session.error }}</text>
      <button class="primary lj-button--block lj-button--multiline" :loading="busy" :disabled="busy" @tap="submit">{{ credentials.token ? '重试恢复登录' : '微信登录并进入' }}</button>
      <text class="muted">仅首次入驻需要在下一页选择学校并确认协议。</text>
      <button class="lj-button--text" open-type="contact">登录遇到问题？联系平台申诉</button>
    </template>
  </view>
  </LoginShell>
</template>
<style scoped src="./login-form.css"></style>
