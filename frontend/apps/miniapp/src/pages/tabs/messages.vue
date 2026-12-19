<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { onHide, onReady, onShow } from '@dcloudio/uni-app'
import { schoolTheme } from '../../features/school-context/theme'
import { messageTopbarLayout } from '../../features/direct-messages/topbar-layout'
import { useProtectedScreen } from '../../app/page-lifecycle'
import TabPending from './TabPending.vue'
const { screen, allowed, error, retry } = useProtectedScreen(false, () => false, true)
import Screen from '../../features/direct-messages/MessageCenter.vue'
const layout = ref(messageTopbarLayout())
let visible = true
function measureTopbar() {
  if (!visible) return
  let window, capsule, hostFontSize
  try { window = uni.getWindowInfo() } catch { window = undefined }
  try { capsule = uni.getMenuButtonBoundingClientRect() } catch { capsule = undefined }
  try { hostFontSize = uni.getAppBaseInfo?.().hostFontSizeSetting } catch { hostFontSize = undefined }
  if (!window && !capsule) return
  const next = messageTopbarLayout(window, capsule, hostFontSize)
  if (next.statusBarHeight !== layout.value.statusBarHeight || next.rowHeight !== layout.value.rowHeight || next.rightInset !== layout.value.rightInset || next.fontScale !== layout.value.fontScale || next.filterInHeader !== layout.value.filterInHeader) layout.value = next
}
measureTopbar()
onShow(() => { visible = true; measureTopbar() })
onReady(measureTopbar)
onHide(() => { visible = false })
uni.onWindowResize?.(measureTopbar)
onUnmounted(() => { visible = false; uni.offWindowResize?.(measureTopbar) })
</script>
<template>
  <view class="root-page" :style="schoolTheme">
    <view v-if="!allowed" :style="{ paddingTop: `${layout.totalHeight}px` }"><TabPending :error="error" @retry="retry" /></view>
    <Screen v-if="allowed" ref="screen" :topbar="layout" />
  </view>
</template>
