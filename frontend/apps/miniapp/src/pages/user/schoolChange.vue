<script setup lang="ts">
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from '../../features/school-changes/SchoolChange.vue'
const { screen, allowed, checking, error, retry } = useProtectedScreen()
</script>
<template>
  <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
  <Screen v-if="allowed" ref="screen" />
</template>
