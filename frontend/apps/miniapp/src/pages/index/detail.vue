<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen(true)
import Screen from './features/community/Detail.vue'
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
const id = ref(''),
  school = ref('')
const intent = ref('')
const comment = ref('')
onLoad((query) => {
  id.value = String(query?.id ?? '')
  school.value = String(query?.school ?? '')
  comment.value = String(query?.comment ?? '')
  intent.value = query?.intent === 'comments' ? 'comments' : ''
})
</script>
<template>
  <view id="post-detail-page" :style="schoolTheme">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" :id="id" :school="school" :intent="intent" :comment="comment" />
  </view>
</template>
