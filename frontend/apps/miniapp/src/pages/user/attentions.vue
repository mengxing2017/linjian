<script setup lang="ts">
import { schoolTheme } from '../../features/school-context/theme'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen()
import Screen from '../../features/community/UserRelations.vue'
import { session } from '../../features/identity/session'
import { schoolContext } from '../../features/school-context/context'
</script>
<template>
  <view :style="schoolTheme">
    <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" :school="schoolContext.id" :user="session.user?.id ?? ''" initial="following" />
  </view>
</template>
