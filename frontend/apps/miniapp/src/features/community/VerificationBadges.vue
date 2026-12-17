<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ badges?: unknown; variant?: 'inline' | 'profile' | 'labels' }>(), { variant: 'inline' })
const kinds = ['student', 'merchant'] as const
const names = { student: '学生认证', merchant: '商户认证' }
const labels = { student: '本校学生', merchant: '认证商户' }
const icons = {
  student: '/static/icons/verification-student.png',
  merchant: '/static/icons/verification-merchant.png',
}
const values = computed(() => {
  const badges = Array.isArray(props.badges) ? props.badges : []
  return kinds.filter(kind => badges.includes(kind))
})
</script>

<template>
  <view v-if="values.length && variant === 'labels'" class="verification-labels">
    <text v-for="kind in values" :key="kind" class="verification-label" :class="kind">{{ labels[kind] }}</text>
  </view>
  <view v-else-if="values.length" class="verification-badges" :class="{ 'profile-badges': variant === 'profile' }"
    :aria-hidden="variant === 'profile' ? true : undefined">
    <image v-for="kind in values" :key="kind" class="verification-icon" :src="icons[kind]" mode="aspectFit" :aria-label="names[kind]" />
  </view>
</template>

<style scoped>
.verification-badges { display: inline-flex; flex: none; flex-wrap: nowrap; align-items: center; gap: 6rpx; }
.verification-icon { width: 32rpx; height: 32rpx; flex: none; }
.profile-badges .verification-icon { width: 36rpx; height: 36rpx; }
.verification-labels { display: flex; flex-wrap: wrap; align-items: center; gap: 6rpx 12rpx; margin-top: 8rpx; }
.verification-label { padding: 3rpx 14rpx; border: 1px solid; border-radius: 12rpx; font-size: 24rpx; font-weight: 700; white-space: nowrap; line-height: 1.4; }
.verification-label.student { color: #116347; background: #ddf7e9; border-color: #a9dfc5; }
.verification-label.merchant { color: #963a09; background: #ffeddc; border-color: #f3c49b; }
</style>
