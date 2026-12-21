<script setup lang="ts">
import { ref } from 'vue'
import { onLoad, onPageScroll } from '@dcloudio/uni-app'
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from './features/community/UserHome.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen()
const user = ref(''), school = ref(''), tab = ref('posts'), cancelled = ref(false)
onLoad(query => {
  cancelled.value = query?.mode === 'cancelled'
  user.value = cancelled.value ? '' : String(query?.user ?? '')
  school.value = String(query?.school ?? ''); tab.value = String(query?.tab ?? 'posts')
})
onPageScroll(event => { (screen.value as InstanceType<typeof Screen> | undefined)?.scroll(event.scrollTop) })
</script>
<template>
  <view :style="schoolTheme"><PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" /><Screen v-if="allowed" ref="screen" :school="school" :user="user" :initial="tab" :cancelled="cancelled" /></view>
</template>
