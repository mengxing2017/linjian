<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen()
import Screen from '../../features/community/Publish.vue'
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
const id = ref(''),
  school = ref('')
onLoad((query) => {
  id.value = String(query?.id ?? '')
  school.value = String(query?.school ?? '')
})
</script>
<template>
  <view :style="schoolTheme">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" :id="id || undefined" :school="school || undefined" />
  </view>
</template>
