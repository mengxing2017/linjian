<script setup lang="ts">
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from './features/community/UserRelations.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen()
const user = ref(''), school = ref(''), kind = ref('following'), cancelled = ref(false)
onLoad(query => {
  cancelled.value = query?.mode === 'cancelled'
  user.value = cancelled.value ? '' : String(query?.user ?? '')
  school.value = String(query?.school ?? ''); kind.value = String(query?.kind ?? 'following')
})
</script>
<template>
  <view :style="schoolTheme"><PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" /><Screen v-if="allowed" ref="screen" :school="school" :user="user" :initial="kind" :cancelled="cancelled" /></view>
</template>
