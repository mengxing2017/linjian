<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen(true)
import Feed from '../../features/community/Feed.vue'
import Search from '../../features/community/Search.vue'
import { postSearchRoute } from '../../features/community/search-route'
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
const view = ref<'search' | 'mine' | 'collect'>('search')
onLoad((query) => {
  const route = postSearchRoute(query?.view)
  view.value = route.view
  uni.setNavigationBarTitle({ title: route.title })
})
</script>
<template>
  <view :style="schoolTheme">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Search v-if="allowed && view === 'search'" ref="screen" />
    <Feed
      v-else-if="allowed && view !== 'search'"
      ref="screen"
      :initial="view"
      :search-page="true"
      locked-mode
    />
  </view>
</template>
