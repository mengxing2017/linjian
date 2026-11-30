<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useScreen } from '../../app/page-lifecycle'
import { onShow } from '@dcloudio/uni-app'
import { siteState } from '../../features/site/state'
onShow(() => {
  void uni.setNavigationBarTitle({ title: siteState.settings.value?.site_name?.trim() || '登录' })
})
const screen = useScreen()
import Screen from '../../features/identity/Login.vue'
</script>
<template>
  <view :style="schoolTheme"><Screen ref="screen" /></view>
</template>
