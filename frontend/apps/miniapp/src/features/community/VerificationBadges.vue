<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ badges?: unknown }>()
const values = computed(() => Array.isArray(props.badges) ? props.badges : [])
</script>

<template>
  <view v-if="values.includes('student') || values.includes('merchant')" class="verification-badges">
    <text v-if="values.includes('student')" class="verification-badge student">学生认证</text>
    <text v-if="values.includes('merchant')" class="verification-badge merchant">商家认证</text>
  </view>
</template>

<style scoped>
.verification-badges { display: inline-flex; flex-wrap: wrap; gap: 6rpx; vertical-align: middle; }
.verification-badge { padding: 3rpx 9rpx; border-radius: 8rpx; font-size: 20rpx; line-height: 1.3; white-space: nowrap; }
.student { color: #1848a3; background: #eaf1ff; }
.merchant { color: #875010; background: #fff0d6; }
</style>
