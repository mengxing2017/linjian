<script setup lang="ts">
import { ref } from 'vue'
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from '../../features/identity/CancelAccount.vue'
const submitting = ref(false)
const { screen, allowed, checking, error, retry } = useProtectedScreen(false, () => submitting.value)
function submission(value: boolean) { submitting.value = value; if (!value) void retry() }
</script>
<template>
  <view :style="schoolTheme">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" @submission="submission" />
  </view>
</template>
