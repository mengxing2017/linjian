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
let measured = false
let pendingMeasure: ReturnType<typeof setTimeout> | undefined
const onWindowResize = () => { measured = false; scheduleMeasure() }
function measureTopbar() {
  if (!visible) return
  let window
  let capsule
  try { window = uni.getWindowInfo() } catch {
    try { window = uni.getSystemInfoSync() } catch { window = undefined }
  }
  try { capsule = uni.getMenuButtonBoundingClientRect() } catch { capsule = undefined }
  const next = homeTopbarLayout(window, capsule)
  if (next.statusBarHeight !== layout.value.statusBarHeight || next.rowHeight !== layout.value.rowHeight || next.rightInset !== layout.value.rightInset) layout.value = next
  measured = true
}
function scheduleMeasure() {
  if (measured || pendingMeasure !== undefined || !visible) return
  pendingMeasure = setTimeout(() => {
    pendingMeasure = undefined
    measureTopbar()
  }, 0)
}
function search() {
  if (visible && allowed.value) navigate('/pages/index/search')
}
onShow(() => { visible = true; scheduleMeasure() })
onReady(scheduleMeasure)
onHide(() => { visible = false; if (pendingMeasure !== undefined) { globalThis.clearTimeout(pendingMeasure); pendingMeasure = undefined } })
uni.onWindowResize?.(onWindowResize)
onUnmounted(() => { visible = false; if (pendingMeasure !== undefined) { globalThis.clearTimeout(pendingMeasure); pendingMeasure = undefined }; uni.offWindowResize?.(onWindowResize) })
</script>
<template>
  <view class="root-page" :style="schoolTheme">
    <HomeTopbar :school="allowed ? schoolContext.school : undefined" :layout="layout" @search="search" />
    <view class="home-topbar-spacer" :style="{ height: `${layout.totalHeight}px` }" aria-hidden="true" />
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" initial="feed" home-page />
  </view>
</template>
