<script setup lang="ts">
import LoginShell from './LoginShell.vue'
import SiteBrand from '../site/SiteBrand.vue'
import { ref } from 'vue'
import { restoreSession, session } from './session'
import { credentials } from '../../app/credentials'
import { form } from './onboarding-form'
const { progress, bound, busy, error } = form
let entry = 0
let checkingSession: Promise<void> | undefined
const checking = ref(!!credentials.token)
function goHome() { return uni.reLaunch({ url: '/pages/index/index' }) }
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
      try { await withTimeout(restoreSession(), 15000) } catch { /* 失效或超时会话继续走登录/入驻流程 */ }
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
    await checkSession()
    if (turn !== entry) return
    if (session.ready && session.user?.bound_school_id) {
      checking.value = true
      try { await goHome() } finally { checking.value = false }
      return
    }
    if (progress.value && !bound.value) await uni.redirectTo({ url: '/pages/user/onboarding' })
  },
})
</script>
<template>
  <LoginShell>
  <view class="login">
    <template v-if="checking || (session.ready && session.user?.bound_school_id)">
      <SiteBrand />
      <text class="heading">{{ checking ? '正在检查登录状态' : '正在进入' }}</text>
      <text class="muted">{{ checking ? '请稍候…' : '正在返回首页…' }}</text>
      <button v-if="!checking" class="primary" @tap="goHome">返回首页</button>
    </template>
    <template v-else>
      <SiteBrand />
      <text class="heading">欢迎来到校园社区</text>
      <text class="muted">使用微信身份登录，已入驻用户直接进入校园社区。</text>
      <text v-if="error || session.error" class="error">{{ error || session.error }}</text>
      <button class="primary" :loading="busy" :disabled="busy" @tap="submit">{{ credentials.token ? '重试恢复登录' : '微信登录并进入' }}</button>
      <text class="muted">仅首次入驻需要在下一页选择学校并确认协议。</text>
      <button class="skip" :disabled="busy" @tap="goHome">暂不登录</button>
    </template>
  </view>
  </LoginShell>
</template>
<style scoped src="./login-form.css"></style>
