<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { onHide, onReady, onShow } from '@dcloudio/uni-app'
import { schoolTheme } from '../../features/school-context/theme'
import { schoolContext } from '../../features/school-context/context'
import HomeTopbar from '../../features/school-context/HomeTopbar.vue'
import { homeTopbarLayout } from '../../shared/home-topbar-layout'
import { navigate } from '../../shared/use-page'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen(true)
import Screen from '../../features/community/Feed.vue'
const layout = ref(homeTopbarLayout())
let visible = true
function measureTopbar() {
  if (!visible) return
  let window
  let capsule
  try { window = uni.getWindowInfo() } catch {
    try { window = uni.getSystemInfoSync() } catch { window = undefined }
  }
  try { capsule = uni.getMenuButtonBoundingClientRect() } catch { capsule = undefined }
  layout.value = homeTopbarLayout(window, capsule)
}
function search() {
  if (visible && allowed.value) navigate('/pages/index/search')
}
onShow(() => { visible = true; measureTopbar() })
onReady(measureTopbar)
onHide(() => { visible = false })
uni.onWindowResize?.(measureTopbar)
onUnmounted(() => { visible = false; uni.offWindowResize?.(measureTopbar) })
</script>
<template>
  <view class="root-page" :style="schoolTheme">
    <HomeTopbar :school="allowed ? schoolContext.school : undefined" :layout="layout" @search="search" />
    <view class="home-topbar-spacer" :style="{ height: `${layout.totalHeight}px` }" aria-hidden="true" />
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" initial="feed" home-page />
  </view>
</template>
