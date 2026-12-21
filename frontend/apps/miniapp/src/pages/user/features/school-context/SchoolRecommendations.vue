<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { credentials } from '../../../../app/credentials'
import { handlePageError } from '../../../../shared/use-page'
import { onScopeChange } from '../../../../features/school-context/context'
import { location, type Coordinates } from './location'
import { createSchoolRecommendations } from './school-recommendations'
import type { SchoolRecommendation, Cancellation } from '../../../../features/school-context/api'
const props = defineProps<{ request: (coordinates: Coordinates, signal: Cancellation) => Promise<SchoolRecommendation[]>; disabled?: boolean; preflight?: boolean; autoStart?: boolean }>()
const emit = defineEmits<{ choose: [school: SchoolRecommendation]; results: [items: SchoolRecommendation[]]; settled: [items: SchoolRecommendation[]] }>()
const controller = createSchoolRecommendations({ ...location, request: (coordinates, signal) => props.request(coordinates, signal), failure: handlePageError, workBudgetMs: props.preflight ? 3000 : undefined })
const { state, error, items } = controller
const busy = computed(() => ['authorizing', 'locating', 'loading'].includes(state.value))
watch(state, value => {
  if (props.preflight) {
    if (value === 'success') emit('settled', items.value)
    else if (value === 'empty') emit('settled', [])
  } else if (value === 'success') emit('results', items.value)
})
const stopScope = onScopeChange(() => { if (!props.preflight) controller.clear() })
const stopCredentials = credentials.subscribe(controller.clear)
onUnmounted(() => { controller.clear(); stopScope(); stopCredentials() })
function choose(school: SchoolRecommendation) { controller.clear(); emit('choose', school) }
async function settings() {
  try { await uni.openSetting({}); await recommend() }
  catch { error.value = '无法打开授权设置，请在微信设置中检查，或手动搜索学校' }
}
async function privacy() {
  try { await location.openPrivacyContract() }
  catch { error.value = '无法打开微信隐私保护指引，请重试或手动选择学校' }
}
function recommend() { if (!props.disabled) return controller.recommend() }
onMounted(() => { if (props.preflight || props.autoStart) void recommend() })
defineExpose({ clear: controller.clear })
</script>
<template>
  <view class="recommendations lj-control-stack">
    <text class="muted">仅用本次位置推荐学校，提交后才会绑定。</text>
    <template v-if="state === 'privacy'">
      <text>请阅读微信隐私保护指引，同意本次位置使用后再继续。</text>
      <button @tap="privacy">查看隐私保护指引</button>
      <button id="linjian-school-location-privacy" :disabled="disabled" open-type="agreePrivacyAuthorization" @agreeprivacyauthorization="recommend">同意并继续推荐</button>
      <button v-if="!preflight" @tap="controller.decline">不同意，手动选择</button>
    </template>
    <text v-else-if="preflight && busy" class="muted">正在准备附近学校推荐…</text>
    <template v-else>
      <button v-if="state !== 'denied' || !preflight" class="lj-button--multiline" :disabled="busy || disabled" :loading="busy" @tap="recommend">{{ busy ? '正在推荐学校' : preflight ? '重试位置推荐' : '使用位置推荐' }}</button>
      <text v-if="state === 'empty'" class="muted">暂无可推荐学校，请搜索选择。</text>
      <button class="lj-choice" v-for="school in items" :key="school.id" :disabled="disabled" @tap="choose(school)">
        {{ school.short_name || school.name }} · {{ school.province }} {{ school.city }} · 约 {{ school.distance_m < 1000 ? `${Math.round(school.distance_m)} 米` : `${(school.distance_m / 1000).toFixed(1)} 公里` }}（直线距离）
      </button>
    </template>
    <text v-if="error" class="error">{{ error }}</text>
    <button v-if="state === 'denied'" :disabled="disabled" @tap="settings">去设置开启位置权限</button>
  </view>
</template>
