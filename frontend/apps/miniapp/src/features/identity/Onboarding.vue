<script setup lang="ts">
import LoginShell from './LoginShell.vue'
import SiteBrand from '../site/SiteBrand.vue'
import { onUnmounted, ref, watch } from 'vue'
import { session } from './session'
import { redirectToLogin } from '../../app/auth-navigation'
import { legalTitles } from '../legal-documents/api'
import { form } from './onboarding-form'
import SchoolRecommendations from '../school-context/SchoolRecommendations.vue'
import { schoolsApi, type SchoolRecommendation, type Cancellation } from '../school-context/api'
import type { Coordinates } from '../school-context/location'
const { documents, schools, selected, bound, query, more, checked, progress, busy, error, loaded } = form
const recommendations = ref<InstanceType<typeof SchoolRecommendations>>()
const recommendedName = ref('')
let visible = true, lifetime = 0
function hide() { visible = false; lifetime++; recommendations.value?.clear() }
async function goLogin() {
  try { await redirectToLogin() }
  catch { error.value = '登录页未能打开，请重试' }
}
watch(query, () => recommendations.value?.clear())
async function recommend(coordinates: Coordinates, signal: Cancellation) {
  const turn = lifetime
  const ticket = await form.recommendationTicket()
  if (!visible || turn !== lifetime || signal.aborted) throw new Error('推荐已取消')
  try { return (await schoolsApi.onboardingRecommendations({ ...coordinates, ticket }, signal)).items }
  catch (failure) {
    if (visible && turn === lifetime && !signal.aborted && failure && typeof failure === 'object' && 'status' in failure && failure.status === 401) {
      form.dispose()
      await goLogin()
    }
    throw failure
  }
}
function chooseRecommendation(school: SchoolRecommendation) { recommendedName.value = school.name; form.choose(school.id) }
function choose(id: string) { recommendations.value?.clear(); recommendedName.value = ''; form.choose(id) }
function find(reset = true) { recommendations.value?.clear(); return form.find(reset) }
async function submit() {
  recommendations.value?.clear()
  const turn = lifetime
  await form.submit()
  if (visible && turn === lifetime && !progress.value && !session.user?.bound_school_id) await goLogin()
}
function open(kind: string) { uni.navigateTo({ url: `/pages/user/policy?kind=${kind}` }) }
function toggle(event: { detail: { value: string[] } }) { form.toggle(event.detail.value) }
async function cancel() {
  recommendations.value?.clear()
  recommendedName.value = ''
  await form.cancel()
  await goLogin()
}
async function show() {
  visible = true
  const turn = lifetime
  if (session.user?.bound_school_id) {
    try { await uni.reLaunch({ url: '/pages/index/index' }) }
    catch { error.value = '校园首页未能打开，请重试' }
    return
  }
  if (!progress.value || bound.value) { await goLogin(); return }
  await form.show()
  if (visible && turn === lifetime && !progress.value && !session.user?.bound_school_id) await goLogin()
}
defineExpose({
  show,
  hide,
})
onUnmounted(hide)
</script>
<template>
  <LoginShell>
  <view class="login">
    <SiteBrand />
    <text class="heading">{{ bound ? '登录校园社区' : '完善入驻信息' }}</text>
    <text class="muted">{{ bound ? '使用微信身份继续登录。' : '选择你的学校，确认协议后完成入驻。' }}</text>
    <view v-if="progress && !bound" class="card">
      <text class="title">选择学校</text>
      <text class="muted">微信身份已验证，选择学校并完成入驻后才会绑定学校。</text>
      <SchoolRecommendations ref="recommendations" :request="recommend" :disabled="busy" @choose="chooseRecommendation" />
      <input v-model="query" class="input" :disabled="busy" placeholder="搜索学校名称、简称或地区" />
      <button :disabled="busy" @tap="find()">搜索学校</button>
      <button v-for="school in schools" :key="school.id" :disabled="busy" :class="{ selected: selected === school.id }" @tap="choose(school.id)">{{ selected === school.id ? '✓ ' : '' }}{{ school.short_name || school.name }} · {{ school.province }} {{ school.city }}</button>
      <text v-if="loaded && !schools.length" class="muted">暂无可选学校，请尝试其他搜索条件。</text>
      <button v-if="more" :disabled="busy" @tap="find(false)">更多学校</button>
      <text v-if="selected" class="muted">已选择：{{ schools.find(row => row.id === selected)?.name || recommendedName }}</text>
    </view>
    <view v-if="progress?.first_login && !bound && documents.length" class="card">
      <text class="title">协议与政策</text>
      <checkbox-group @change="toggle">
        <view v-for="document in documents" :key="`${document.kind}:${document.revision}`" class="row">
          <label><checkbox :value="document.kind" :checked="checked[document.kind] === document.revision" :disabled="busy" />我已阅读并同意</label>
          <text class="selected" @tap.stop="open(document.kind)">《{{ legalTitles[document.kind] }}》</text>
        </view>
      </checkbox-group>
    </view>
    <text v-if="error" class="error">{{ error }}</text>
    <button v-if="error" :disabled="busy" @tap="show">重新读取并核对状态</button>
    <button class="primary" :loading="busy" :disabled="busy" @tap="submit">{{ bound ? '登录并进入' : '完成入驻并进入' }}</button>
    <button :disabled="busy" @tap="cancel">暂不登录</button>
    <text class="muted">{{ bound ? '登录后进入校园社区。' : '未完成协议确认与学校准入时不能进入功能页面。暂不登录会回到登录页。' }}</text>
  </view>
  </LoginShell>
</template>
<style scoped src="./login-form.css"></style>
