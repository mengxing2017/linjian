<script setup lang="ts">
import SearchControls from '../../../../shared/SearchControls.vue'
import LoginShell from './LoginShell.vue'
import Avatar from '../../../../features/miniapp-users/Avatar.vue'
import SiteBrand from '../site/SiteBrand.vue'
import { onUnmounted, ref, watch } from 'vue'
import { session } from '../../../../features/identity/session'
import { redirectToLogin } from '../../../../app/auth-navigation'
import { legalTitles } from '../../../../features/legal-documents/api'
import { form } from './onboarding-form'
import SchoolRecommendations from '../school-context/SchoolRecommendations.vue'
import { schoolsApi, type SchoolRecommendation, type Cancellation } from '../../../../features/school-context/api'
import type { Coordinates } from '../school-context/location'
const { nickname, nicknameLength, avatarPath, writeUncertain, locked, documents, schools, selected, bound, query, more, checked, progress, busy, error, loaded } = form
const canChooseAvatar = typeof uni.canIUse === 'function' && uni.canIUse('button.open-type.chooseAvatar')
const nicknameInputType = typeof uni.canIUse === 'function' && uni.canIUse('input.type.nickname') ? 'nickname' : 'text'
const recommendations = ref<InstanceType<typeof SchoolRecommendations>>()
const recommendedName = ref('')
let visible = true, lifetime = 0
function hide() { visible = false; lifetime++; recommendations.value?.clear(); form.hide() }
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
function updateNickname(event: unknown) {
  const value = event && typeof event === 'object' && 'detail' in event ? event.detail : undefined
  if (!locked.value && value && typeof value === 'object' && 'value' in value && typeof value.value === 'string') nickname.value = value.value
}
function chooseAvatar(event: { detail: { avatarUrl?: string } }) { form.chooseAvatar(event.detail.avatarUrl ?? '') }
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
    try { await uni.reLaunch({ url: '/pages/tabs/home' }) }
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
    <text v-if="bound" class="heading">登录校园社区</text>
    <text class="muted">{{ bound ? '使用微信身份继续登录。' : '选择你的学校，确认协议后完成入驻。' }}</text>
    <view v-if="progress?.first_login && !bound" class="card">
      <text class="title">头像与昵称</text>
      <image v-if="avatarPath" :src="avatarPath" style="width: 120rpx; height: 120rpx; border-radius: 50%" />
      <Avatar v-else :source="progress.registration_profile?.default_avatar_url" />
      <text class="muted">{{ avatarPath ? '已选择个人头像，完成入驻后生效。' : '已为你随机分配头像，可直接使用，也可自行更换。' }}</text>
      <button v-if="canChooseAvatar" open-type="chooseAvatar" :disabled="locked" @chooseavatar="chooseAvatar">选择自己的头像</button>
      <text v-else class="muted">当前微信版本可使用系统头像；升级后可在个人资料中更换头像。</text>
      <button v-if="avatarPath" :disabled="locked" @tap="form.useDefaultAvatar">使用系统头像</button>
      <view><text class="lj-required-label">昵称<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <view class="input lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder" v-model="nickname" aria-label="昵称" aria-required="true" :type="nicknameInputType" @blur="updateNickname" :maxlength="-1" :disabled="locked" placeholder="填写你在校园社区展示的昵称" /></view>
      <text class="muted">{{ nicknameLength }}/100 个字符，昵称允许重名。</text>
    </view>
    <view v-if="progress && !bound" class="card">
      <view class="title"><text class="lj-required-label">选择学校<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <text class="muted">微信身份已验证，选择学校并完成入驻后才会绑定学校。</text>
      <SchoolRecommendations ref="recommendations" :request="recommend" :disabled="locked" @choose="chooseRecommendation" />
      <SearchControls v-model="query" placeholder="搜索学校名称、简称或地区" :disabled="locked" search-label="搜索学校" @submit="find()" />
      <button class="lj-choice" v-for="school in schools" :key="school.id" :disabled="locked" :class="{ selected: selected === school.id }" @tap="choose(school.id)">{{ selected === school.id ? '✓ ' : '' }}{{ school.short_name || school.name }} · {{ school.province }} {{ school.city }}</button>
      <text v-if="loaded && !schools.length" class="muted">暂无可选学校，请尝试其他搜索条件。</text>
      <button v-if="more" :disabled="locked" @tap="find(false)">更多学校</button>
      <text v-if="selected" class="muted">已选择：{{ schools.find(row => row.id === selected)?.name || recommendedName }}</text>
    </view>
    <view v-if="progress?.first_login && !bound && documents.length" class="card">
      <view class="title"><text class="lj-required-label">协议与政策<text class="lj-required-mark" aria-hidden="true">*</text></text></view>
      <checkbox-group @change="toggle">
        <view v-for="document in documents" :key="`${document.kind}:${document.revision}`" class="row">
          <label><checkbox :value="document.kind" :checked="checked[document.kind] === document.revision" :disabled="locked" />我已阅读并同意</label>
          <text class="selected" @tap.stop="open(document.kind)">《{{ legalTitles[document.kind] }}》</text>
        </view>
      </checkbox-group>
    </view>
    <text v-if="writeUncertain" class="muted">上次入驻结果尚未确认，暂时无法修改资料。请先核对状态后继续。</text>
    <text v-if="error" class="error">{{ error }}</text>
    <button v-if="error" :disabled="busy" @tap="show">重新读取并核对状态</button>
    <button class="primary lj-button--block lj-button--multiline" :loading="busy" :disabled="busy" @tap="submit">{{ writeUncertain ? '核对并继续入驻' : bound ? '登录并进入' : '完成入驻并进入' }}</button>
    <button class="lj-button--text" :disabled="busy" @tap="cancel">暂不登录</button>
    <text class="muted">{{ bound ? '登录后进入校园社区。' : '未完成协议确认与学校准入时不能进入功能页面。暂不登录会回到登录页。' }}</text>
  </view>
  </LoginShell>
</template>
<style scoped src="./login-form.css"></style>
