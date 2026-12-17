<script setup lang="ts">
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useProtectedScreen } from '../../app/page-lifecycle'
import { schoolTheme } from '../../features/school-context/theme'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from './features/community/Report.vue'

const { screen, allowed, checking, error, retry } = useProtectedScreen()
const school = ref(''), id = ref(''), comment = ref(''), kind = ref('')
onLoad(query => {
  school.value = String(query?.school ?? '')
  id.value = String(query?.id ?? '')
  comment.value = String(query?.comment ?? '')
  kind.value = String(query?.kind ?? '')
})
</script>
<template>
  <view :style="schoolTheme">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" :target-school="school" :id="id" :target-comment="comment" :target-kind="kind" />
  </view>
</template>
