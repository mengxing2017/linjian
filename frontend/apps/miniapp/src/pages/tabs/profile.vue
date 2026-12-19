<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import TabPending from './TabPending.vue'
const { screen, allowed, error, retry } = useProtectedScreen()
import Screen from '../../features/community/Profile.vue'
</script>
<template>
  <view class="root-page" :style="schoolTheme">
    <TabPending v-if="!allowed" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" />
  </view>
</template>
