<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref } from 'vue'
import SearchControls from '../../../../shared/SearchControls.vue'
import LoginShell from './LoginShell.vue'
import Avatar from '../../../../features/miniapp-users/Avatar.vue'
import { session } from '../../../../features/identity/session'
import { redirectToLogin } from '../../../../app/auth-navigation'
import { legalTitles } from '../../../../features/legal-documents/api'
import type { OnboardingSchool } from '../../../../features/identity/api'
import { form } from './onboarding-form'
import SchoolRecommendations from '../school-context/SchoolRecommendations.vue'
import { schoolsApi, type SchoolRecommendation, type Cancellation } from '../../../../features/school-context/api'
import { nearbyCandidate } from '../school-context/school-recommendations'
import type { Coordinates } from '../school-context/location'

defineProps<{ topbar?: { statusBarHeight: number; rowHeight: number; rightInset: number } }>()
const { nickname, nicknameLength, suggestedNickname, avatarPath, writeUncertain, locked, documents, schools, selected, bound, query, more, progress, busy, error, loaded, searchBusy, searchError, searched, needsConsent, missing, checkedAll, needsOnboarding } = form
const canChooseAvatar = typeof uni.canIUse === 'function' && uni.canIUse('button.open-type.chooseAvatar')
const nicknameInputType = typeof uni.canIUse === 'function' && uni.canIUse('input.type.nickname') ? 'nickname' : 'text'
const recommendations = ref<InstanceType<typeof SchoolRecommendations>>()
const prefetched = ref<SchoolRecommendation[]>([])
const chosen = ref<OnboardingSchool & { distance_m?: number }>()
const activeSchool = computed(() => chosen.value?.id === selected.value ? chosen.value : undefined)
const schoolPicker = ref(false)
const nicknameFocused = ref(false)
const consentBlocked = computed(() => needsConsent.value && !!missing.value.length)
const distance = computed(() => {
  const metres = activeSchool.value?.distance_m
  if (metres === undefined) return ''
  return metres < 1000 ? `约 ${Math.round(metres)} 米（直线）` : `约 ${(metres / 1000).toFixed(1)} 公里（直线）`
})
const schoolInfo = computed(() => [activeSchool.value?.province, activeSchool.value?.city, distance.value].filter(Boolean).join(' · '))
let visible = true, lifetime = 0, manualIntent = false

function closePicker() {
  recommendations.value?.clear()
  form.stopSearch()
  schoolPicker.value = false
}
function hide() { visible = false; lifetime++; closePicker(); form.hide() }
async function goLogin() {
  try { await redirectToLogin() }
  catch { error.value = '登录页未能打开，请重试' }
}
async function recommend(coordinates: Coordinates, signal: Cancellation) {
  const turn = lifetime
  const ticket = await form.recommendationTicket()
  if (!visible || turn !== lifetime || signal.aborted) throw new Error('推荐已取消')
  try { return (await schoolsApi.onboardingRecommendations({ ...coordinates, ticket }, signal)).items }
  catch (failure) {
    if (visible && turn === lifetime && !signal.aborted && failure && typeof failure === 'object' && 'status' in failure && failure.status === 401) {
      form.dispose(); closePicker(); await goLogin()
    }
    throw failure
  }
}
function choose(school: OnboardingSchool & { distance_m?: number }) {
  if (locked.value || bound.value) return
  form.choose(school.id)
  chosen.value = school
  closePicker()
}
function pickNearby(items: SchoolRecommendation[]) {
  prefetched.value = []
  if (!visible || !schoolPicker.value || manualIntent || selected.value) return
  const candidate = nearbyCandidate(items)
  if (candidate) choose(candidate)
}
async function openPicker(withLocation = false) {
  if (locked.value || bound.value || schoolPicker.value) return
  manualIntent = false
  form.setQuery('')
  schoolPicker.value = true
  void form.find()
  if (!withLocation) return
  await nextTick()
  if (visible && schoolPicker.value && !manualIntent) void recommendations.value?.recommend()
}
function updateQuery(value: string) {
  manualIntent = true
  recommendations.value?.clear()
  form.setQuery(value)
}
function find() {
  manualIntent = true
  recommendations.value?.clear()
  void form.find()
}
async function submit() {
  if (!loaded.value && !writeUncertain.value) { await show(); return }
  if (!selected.value && !writeUncertain.value) { await openPicker(); return }
  if (!writeUncertain.value && consentBlocked.value) return
  const turn = lifetime
  await form.submit()
  if (!visible || turn !== lifetime) return
  if (!progress.value && !session.user?.bound_school_id) { await goLogin(); return }
  if (!selected.value && error.value) {
    chosen.value = undefined
    await openPicker()
  } else if (progress.value?.first_login && (!nicknameLength.value || nicknameLength.value > 100) && error.value) nicknameFocused.value = true
}
function open(kind: string) {
  void Promise.resolve(uni.navigateTo({ url: `/pages/user/policy?kind=${kind}` })).catch(() => { error.value = '协议未能打开，请重试' })
}
function updateNickname(event: unknown) {
  const value = event && typeof event === 'object' && 'detail' in event ? event.detail : undefined
  if (!locked.value && value && typeof value === 'object' && 'value' in value && typeof value.value === 'string') nickname.value = value.value
}
function blurNickname(event: unknown) { nicknameFocused.value = false; updateNickname(event) }
function chooseAvatar(event: { detail: { avatarUrl?: string } }) { form.chooseAvatar(event.detail.avatarUrl ?? '') }
function toggle(event: { detail: { value: string[] } }) { if (loaded.value) form.acceptDocuments(event.detail.value.includes('accept')) }
async function cancel() {
  if (busy.value) return
  closePicker()
  chosen.value = undefined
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
  if (!needsOnboarding.value) { await goLogin(); return }
  const items = form.takeRecommendations()
  if (items.length) {
    prefetched.value = items
    const candidate = nearbyCandidate(items)
    if (candidate && !locked.value && !selected.value) choose(candidate)
  }
  await form.show()
  if (visible && turn === lifetime && !progress.value && !session.user?.bound_school_id) await goLogin()
}
defineExpose({ show, hide })
onUnmounted(hide)
</script>

<template>
  <view class="onboarding">
    <view class="entry-bar" :style="{ paddingTop: `${topbar?.statusBarHeight ?? 24}px` }">
      <view class="entry-bar-row" :style="{ minHeight: `${topbar?.rowHeight ?? 44}px`, paddingRight: `${topbar?.rightInset ?? 100}px` }">
        <button class="entry-back lj-button--plain" aria-label="返回登录" :disabled="busy" @tap="cancel"><view class="entry-arrow" aria-hidden="true" /></button>
        <text class="entry-bar-title">{{ bound ? '继续登录' : '确认入驻' }}</text>
      </view>
    </view>
    <LoginShell compact>
      <template #hero>
        <text class="entry-kicker">校园社区</text>
        <text class="entry-title">{{ bound ? '继续登录' : '完善入驻信息' }}</text>
        <text class="entry-muted">{{ bound ? '确认后继续进入已绑定的校园。' : '确认学校，设置你在校园里展示的资料。' }}</text>
      </template>
      <view v-if="needsOnboarding" class="entry-main" :aria-hidden="schoolPicker">
        <view class="entry-card">
          <view class="entry-section">
            <view class="entry-row">
              <view class="entry-section-title"><text class="entry-number" aria-hidden="true">01</text><text>入驻学校</text></view>
              <button v-if="!bound" class="entry-link lj-button--plain" :disabled="locked" @tap="openPicker()">{{ selected ? '更换' : '选择学校' }}</button>
            </view>
            <view class="entry-school-name"><text v-if="distance" class="entry-badge">附近推荐</text><text>{{ activeSchool?.name || (bound ? '当前绑定学校' : '还未选择学校') }}</text></view>
            <text v-if="schoolInfo" class="entry-muted">{{ schoolInfo }}</text>
            <button v-if="!bound && prefetched.length && !selected" class="entry-link entry-location lj-button--plain" :disabled="locked" @tap="openPicker()">查看 {{ prefetched.length }} 所附近学校</button>
            <button v-else-if="!selected && !bound && progress?.first_login" class="entry-link entry-location lj-button--plain" :disabled="locked" @tap="openPicker(true)">使用位置推荐</button>
          </view>
          <view v-if="progress?.first_login && !bound" class="entry-section">
            <view class="entry-section-title"><text class="entry-number" aria-hidden="true">02</text><text>头像与昵称</text></view>
            <view class="entry-row entry-person">
              <view class="entry-profile">
                <image v-if="avatarPath" class="entry-avatar" :src="avatarPath" mode="aspectFill" aria-label="自定义头像预览" />
                <Avatar v-else :source="progress.registration_profile?.default_avatar_url" :size="76" />
                <view><text class="entry-label">头像</text><text class="entry-muted">{{ avatarPath ? '已选择自定义头像' : '已使用系统头像' }}</text></view>
              </view>
              <view class="entry-actions">
                <button v-if="canChooseAvatar" class="entry-link lj-button--plain" open-type="chooseAvatar" :disabled="locked" @chooseavatar="chooseAvatar">选择自定义头像</button>
                <button v-if="avatarPath" class="entry-link lj-button--plain" :disabled="locked" @tap="form.useDefaultAvatar">使用系统头像</button>
              </view>
            </view>
            <text v-if="!canChooseAvatar" class="entry-muted">升级后可在个人资料中更换头像。</text>
            <text class="entry-label">昵称（必填）</text>
            <input class="entry-input" :type="nicknameInputType" :value="nickname" :focus="nicknameFocused" :disabled="locked" :maxlength="-1" aria-label="昵称（必填）" placeholder="输入你的校园昵称" @input="updateNickname" @blur="blurNickname" />
            <view class="entry-row entry-nickname-help">
              <text class="entry-muted">昵称允许重名，入驻后可改。</text>
              <button v-if="suggestedNickname && !nickname.trim()" class="entry-link lj-button--plain" :disabled="locked" @tap="form.useSuggestedNickname">使用「{{ suggestedNickname }}」</button>
              <text v-else-if="nicknameLength >= 90" class="entry-muted">{{ nicknameLength }}/100</text>
            </view>
          </view>
        </view>
        <view class="entry-footer">
          <view v-if="needsConsent && (loaded || !error)" class="entry-consent">
            <checkbox-group @change="toggle">
              <label class="entry-consent-label"><checkbox value="accept" color="#175b47" :checked="checkedAll" :disabled="locked || !loaded" />我已阅读并同意</label>
            </checkbox-group>
            <button v-for="document in documents" :key="document.kind" class="entry-link entry-policy lj-button--plain" @tap="open(document.kind)">《{{ legalTitles[document.kind] }}》</button>
          </view>
          <text v-if="error" class="entry-error" role="alert">{{ error }}</text>
          <button class="primary entry-submit lj-button--block lj-button--multiline" :loading="busy" :disabled="busy || (loaded && !!selected && consentBlocked && !writeUncertain)" @tap="submit">
            {{ writeUncertain ? '重试上次提交' : !loaded ? (busy ? '正在加载' : '重试加载') : !selected ? '选择学校' : bound ? '继续登录' : '确认学校并入驻' }}
          </button>
          <text v-if="loaded && !writeUncertain && !bound" class="entry-note">{{ consentBlocked && selected ? '请先勾选已配置的协议，再提交入驻。' : '提交成功后才会绑定学校。' }}</text>
        </view>
      </view>
    </LoginShell>
    <view v-if="schoolPicker" class="entry-overlay" @tap="closePicker" @touchmove.stop>
      <view class="entry-sheet" role="dialog" aria-modal="true" aria-label="选择入驻学校" @tap.stop>
        <view class="entry-row entry-sheet-header">
          <text class="entry-section-title">选择入驻学校</text>
          <button class="entry-link lj-button--plain" @tap="closePicker">关闭</button>
        </view>
        <scroll-view class="entry-sheet-scroll" scroll-y>
          <SearchControls :model-value="query" :disabled="locked" placeholder="搜索学校全称、简称或城市" search-label="搜索" @update:model-value="updateQuery" @submit="find" />
          <text v-if="error && !selected" class="entry-error" role="alert">{{ error }}</text>
          <text v-if="searchError" class="entry-error" role="alert">{{ searchError }}</text>
          <text v-else-if="searchBusy" class="entry-muted">正在加载学校…</text>
          <text v-else-if="searched && !schools.length" class="entry-muted">未找到学校，请更换关键词。</text>
          <template v-if="!query.trim() && prefetched.length">
            <text class="entry-muted">附近推荐</text>
            <button v-for="school in prefetched" :key="school.id" class="lj-choice entry-option" :disabled="locked" @tap="choose(school)">
              <text>{{ school.name }}</text><text v-if="school.province || school.city" class="entry-muted">{{ [school.province, school.city].filter(Boolean).join(' · ') }}</text>
            </button>
          </template>
          <SchoolRecommendations v-if="progress?.first_login && !query.trim()" ref="recommendations" :request="recommend" :disabled="locked" @choose="choose" @results="pickNearby" />
          <button v-for="school in schools" :key="school.id" class="lj-choice entry-option" :disabled="locked" @tap="choose(school)">
            <text>{{ school.name }}</text><text v-if="school.province || school.city" class="entry-muted">{{ [school.province, school.city].filter(Boolean).join(' · ') }}</text>
          </button>
          <button v-if="more" class="entry-link lj-button--plain" :disabled="searchBusy || locked" @tap="form.find(false)">加载更多</button>
        </scroll-view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.onboarding { display: flex; flex-direction: column; min-height: 100vh; background: #fbfaf4; color: #17362f; }
.entry-bar { background: #fafcf7; }
.entry-bar-row { position: relative; display: flex; align-items: center; box-sizing: border-box; }
.entry-bar-title { position: absolute; left: 0; right: 0; text-align: center; pointer-events: none; font-size: 16px; font-weight: 700; }
.onboarding .entry-back { position: relative; z-index: 1; width: 44px; min-height: 44px; margin: 0; padding: 0; background: transparent; border: 0; box-shadow: none; }
.entry-arrow { width: 10px; height: 10px; border-left: 2px solid #175b47; border-bottom: 2px solid #175b47; transform: rotate(45deg); }
.entry-kicker, .entry-title, .entry-muted, .entry-label, .entry-error, .entry-note { display: block; }
.entry-kicker { color: #175b47; font-size: 12px; font-weight: 750; letter-spacing: 2px; }
.entry-title { margin: 2px 0; font-size: 24px; line-height: 1.3; font-weight: 750; }
.entry-muted { font-size: 13px; line-height: 1.45; color: #50675d; overflow-wrap: anywhere; }
.entry-main { flex: 1; display: flex; flex-direction: column; gap: 10px; }
.entry-card { padding: 0 12px; border: 1px solid #dce5d9; border-radius: 16px; background: #fffefa; box-shadow: 0 5px 15px #315e4110; }
.entry-section { padding: 7px 0; }
.entry-section + .entry-section { border-top: 1px solid #dce5d9; }
.entry-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.entry-section-title { display: flex; align-items: center; gap: 7px; font-size: 15px; font-weight: 700; }
.entry-number, .entry-badge { flex-shrink: 0; padding: 2px 5px; border-radius: 5px; background: #e6f2dd; color: #305c29; font-size: 11px; font-weight: 700; }
.entry-school-name { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin: 0 0 3px; font-size: 16px; font-weight: 700; overflow-wrap: anywhere; }
.onboarding .entry-link { min-height: 44px; padding: 3px 4px; margin: 0; border: 0; box-shadow: none; background: transparent; color: #175b47; font-size: 13px; line-height: 1.45; font-weight: 700; }
.onboarding .entry-location { padding-left: 0; }
.entry-person { margin: 3px 0 4px; }
.entry-profile { min-width: 0; display: flex; align-items: center; gap: 8px; }
.entry-avatar { width: 76rpx; height: 76rpx; flex-shrink: 0; border-radius: 50%; }
.entry-actions { display: flex; flex: 0 1 auto; justify-content: flex-end; flex-wrap: wrap; }
.entry-label { font-size: 13px; font-weight: 650; margin-bottom: 3px; }
.entry-input { box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 10px; background: #fbfcf6; border: 1px solid #dce5d9; border-radius: 9px; font-size: 15px; }
.entry-nickname-help { min-height: 36px; }
.entry-nickname-help .entry-link { flex: 0 1 auto; overflow-wrap: anywhere; }
.entry-footer { display: flex; flex-direction: column; gap: 3px; margin-top: auto; }
.entry-consent { display: flex; flex-wrap: wrap; align-items: center; gap: 0 4px; }
.entry-consent-label { display: flex; align-items: center; min-height: 44px; gap: 5px; font-size: 13px; }
.onboarding .entry-policy { font-size: 12px; text-decoration: underline; }
.onboarding .entry-submit { min-height: 46px; border: 0; border-radius: 10px; background: #175b47; color: #fff; font-weight: 700; }
.onboarding .entry-submit[disabled] { background: #e0e8e3; color: #465f55; opacity: 1; }
.entry-note { color: #50675d; font-size: 12px; text-align: center; margin-top: 3px; }
.entry-error { color: #943c24; font-size: 13px; overflow-wrap: anywhere; }
.entry-overlay { position: fixed; inset: 0; z-index: 50; display: flex; align-items: flex-end; justify-content: center; background: #122a247a; }
.entry-sheet { box-sizing: border-box; width: 100%; max-width: 480px; background: #fffefa; padding: 8px 14px calc(12px + env(safe-area-inset-bottom)); border-radius: 16px 16px 0 0; }
.entry-sheet-scroll { height: 60vh; margin-top: 4px; }
.onboarding .entry-option { min-height: 44px; margin: 6px 0; text-align: left; }
</style>
