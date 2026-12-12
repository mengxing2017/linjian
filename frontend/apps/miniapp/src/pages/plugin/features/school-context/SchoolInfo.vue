<script setup lang="ts">
import { computed } from 'vue'
import { requireSchool, schoolContext } from '../../../../features/school-context/context'
import { usePage } from '../../../../shared/use-page'
import BrandImage from '../../../../features/school-context/BrandImage.vue'
import { defaultTheme, themeColor } from '../../../../features/school-context/branding'
import { formatRegion } from '@linjian/china-regions'
const { busy, error, run } = usePage()
const school = computed(() => schoolContext.school?.name.trim() ? schoolContext.school : undefined)
const region = computed(() => school.value ? formatRegion(school.value).trim() : '')
const coverStyle = computed(() => ({
  background: `linear-gradient(135deg,${themeColor(school.value?.theme_primary, defaultTheme.theme_primary)},${themeColor(school.value?.theme_secondary, defaultTheme.theme_secondary)})`,
}))
function load(force = false) {
  return run(async () => {
    const ready = await requireSchool(undefined, force)
    if (ready && !school.value) throw new Error('学校资料暂不可用')
  })
}
defineExpose({ show: () => load(), refresh: () => load(true) })
</script>
<template>
  <view class="page school-info-page">
    <view v-if="busy" class="school-info-status" role="status">正在加载学校资料…</view>
    <view v-else-if="error" class="school-info-status">
      <text role="alert">{{ school ? '学校资料暂未更新，请重试。' : '学校资料暂不可用，请稍后重试。' }}</text>
      <button class="school-info-retry" hover-class="school-info-retry-pressed" @tap="load(true)">重试</button>
    </view>
    <view v-if="school" :key="school.id" class="school-info-card">
      <view class="school-info-cover" :class="{ 'school-info-cover--plain': !school.header_bg_image_url }" :style="coverStyle" aria-hidden="true">
        <BrandImage :school="school.id" purpose="header" :revision="school.revision" :enabled="!!school.header_bg_image_url" />
      </view>
      <view class="school-info-identity">
        <view class="school-info-logo" aria-hidden="true">
          <BrandImage :school="school.id" purpose="logo" :revision="school.revision" :enabled="!!school.logo_url" />
        </view>
        <view class="school-info-copy">
          <text class="school-info-name" role="heading" aria-level="2">{{ school.name.trim() }}</text>
          <text v-if="region" class="school-info-region">{{ region }}</text>
        </view>
      </view>
    </view>
  </view>
</template>
<style scoped>
.school-info-page { padding: 32rpx; }
.school-info-card { overflow: hidden; border: 1px solid #e5eaed; border-radius: 30rpx; background: #fff; }
.school-info-cover { position: relative; height: 256rpx; overflow: hidden; }
.school-info-cover--plain { height: 32rpx; }
.school-info-identity { display: flex; align-items: flex-start; gap: 28rpx; padding: 48rpx 40rpx 52rpx; }
.school-info-logo { display: flex; align-items: center; justify-content: center; width: 96rpx; height: 96rpx; flex-shrink: 0; border-radius: 16rpx; background: #edf3f2; color: #446a6a; }
.school-info-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.school-info-name { display: block; color: #202c3b; font-size: 44rpx; font-weight: 600; line-height: 1.4; white-space: normal; }
.school-info-region { display: block; margin-top: 16rpx; color: #667085; font-size: 28rpx; line-height: 1.6; white-space: normal; }
.school-info-status { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; margin-bottom: 24rpx; color: #667085; font-size: var(--linjian-font-body); line-height: 1.6; }
.school-info-page button.school-info-retry { display: inline-flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; margin: 0; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; box-shadow: none; color: #285f65; font-size: 14px; line-height: 1.5; }
.school-info-page button.school-info-retry::before, .school-info-page button.school-info-retry::after { border: 0; box-shadow: none; }
.school-info-page button.school-info-retry-pressed { background: #edf3f2; }
</style>
