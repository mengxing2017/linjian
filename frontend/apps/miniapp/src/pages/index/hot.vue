<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen(true)
import Screen from '../../features/community/Feed.vue'
</script>
<template>
  <view class="root-page" :style="schoolTheme">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" initial="following" locked-mode />
  </view>
</template>
