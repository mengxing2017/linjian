<script setup lang="ts">
import LoginShell from './LoginShell.vue'
import SiteBrand from '../site/SiteBrand.vue'
import { nextTick, onUnmounted, ref } from 'vue'
import { restoreSession, session } from '../../../../features/identity/session'
import { credentials } from '../../../../app/credentials'
import { form } from './onboarding-form'
import { resumeReturnTarget } from './resume-target'
import { loadSchool } from '../../../../features/school-context/context'
import { resumeCancellation } from '../../../../features/identity/cancellation-record'
import { schoolsApi, type Cancellation, type SchoolRecommendation } from '../../../../features/school-context/api'
import SchoolRecommendations from '../school-context/SchoolRecommendations.vue'
import type { Coordinates } from '../school-context/location'
const { needsOnboarding, progress, bound, selected, busy, error } = form
let entry = 0
let visible = true
let preflightTicket = ''
let openingOnboarding: Promise<void> | undefined
const preflight = ref(false)
const recommendations = ref<InstanceType<typeof SchoolRecommendations>>()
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
  const turn = entry
  if (credentials.token) {
    await checkSession()
    if (turn === entry && session.ready && session.user?.bound_school_id) await goHome()
    return
  }
  await form.begin()
  if (visible && !session.user?.bound_school_id && needsOnboarding.value) await enterOnboarding()
}
async function enterOnboarding() {
  if (!visible || preflight.value || !progress.value || openingOnboarding) return
  const { ticket, first_login } = progress.value
  entryError.value = ''
  if (first_login && !bound.value && !selected.value && preflightTicket !== ticket && typeof uni.getPrivacySetting === 'function') {
    preflightTicket = ticket
    preflight.value = true
    await nextTick()
    if (!preflight.value || progress.value?.ticket !== ticket) return
    if (recommendations.value) void recommendations.value.recommend()
    else await finishRecommendations([])
    return
  }
  openingOnboarding = (async () => {
    try { await uni.redirectTo({ url: '/pages/user/onboarding' }) }
    catch { entryError.value = '未能打开入驻页面，请重试' }
  })()
  try { await openingOnboarding } finally { openingOnboarding = undefined }
}
async function recommend(coordinates: Coordinates, signal: Cancellation) {
  const ticket = preflightTicket
  if (!preflight.value || ticket !== progress.value?.ticket || signal.aborted) throw new Error('推荐已取消')
  return (await schoolsApi.onboardingRecommendations({ ...coordinates, ticket }, signal)).items
}
async function finishRecommendations(items: SchoolRecommendation[]) {
  if (!preflight.value) return
  preflight.value = false
  recommendations.value?.clear()
  if (preflightTicket !== progress.value?.ticket) return
  form.stageRecommendations(preflightTicket, items)
  await enterOnboarding()
}
defineExpose({
  show: async () => {
    visible = true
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
    if (needsOnboarding.value) await enterOnboarding()
  },
  hide: () => { visible = false; entry++ },
})
onUnmounted(() => { visible = false; preflight.value = false; entry++ })
</script>
<template>
  <LoginShell>
  <template #hero>
    <SiteBrand compact />
    <text class="login-hero-title">在校园里相遇</text>
    <text class="login-hero-description">认识同校的人，发现身边的新鲜事。</text>
  </template>
  <view class="login">
    <template v-if="checking || (session.ready && session.user?.bound_school_id)">
      <text class="heading">{{ checking ? '正在检查登录状态' : '正在进入' }}</text>
      <text class="muted">{{ checking ? '请稍候…' : '正在进入校园社区…' }}</text>
      <text v-if="entryError || error" class="error">{{ entryError || error }}</text>
      <button v-if="!checking" class="primary lj-button--block" @tap="goHome">重试进入</button>
    </template>
    <template v-else-if="preflight">
      <text class="heading">推荐附近学校</text>
      <SchoolRecommendations ref="recommendations" preflight :request="recommend" @settled="finishRecommendations" />
      <button class="lj-button--text" @tap="finishRecommendations([])">跳过定位，手动选校</button>
    </template>
    <template v-else>
      <text v-if="entryError || error || session.error" class="error">{{ entryError || error || session.error }}</text>
      <button class="primary lj-button--block lj-button--multiline" :loading="busy" :disabled="busy" @tap="submit">{{ credentials.token ? '重试恢复登录' : needsOnboarding ? '继续入驻' : '微信登录' }}</button>
      <text class="muted">已入驻直接进入社区，首次登录请完善入驻信息。</text>
      <button class="lj-button--text" open-type="contact">登录遇到问题？联系平台申诉</button>
    </template>
  </view>
  </LoginShell>
</template>
<style scoped src="./login-form.css"></style>
