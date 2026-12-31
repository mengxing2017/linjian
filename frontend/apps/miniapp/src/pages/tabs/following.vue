<script setup lang="ts">
import { onPageScroll } from '@dcloudio/uni-app'
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import TabPending from './TabPending.vue'
const { screen, allowed, error, retry } = useProtectedScreen(true)
import Screen from '../../features/community/Feed.vue'
onPageScroll(event => { (screen.value as InstanceType<typeof Screen> | undefined)?.scroll?.(event.scrollTop) })
</script>
<template>
  <view class="root-page" :style="schoolTheme">
    <TabPending v-if="!allowed" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" initial="following" locked-mode />
  </view>
</template>
