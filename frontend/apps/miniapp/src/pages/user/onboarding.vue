<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useScreen } from '../../app/page-lifecycle'
import { homeTopbarLayout } from '../../shared/home-topbar-layout'
import { onShow } from '@dcloudio/uni-app'
import { shallowRef } from 'vue'
const screen = useScreen()
const topbar = shallowRef(homeTopbarLayout())
onShow(() => {
  let windowInfo, capsule
  try { windowInfo = uni.getWindowInfo() } catch { windowInfo = undefined }
  try { capsule = uni.getMenuButtonBoundingClientRect() } catch { capsule = undefined }
  topbar.value = homeTopbarLayout(windowInfo, capsule)
})
import Screen from './features/identity/Onboarding.vue'
</script>
<template>
  <view :style="schoolTheme"><Screen ref="screen" :topbar="topbar" /></view>
</template>
