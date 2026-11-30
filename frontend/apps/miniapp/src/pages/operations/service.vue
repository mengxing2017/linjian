<script setup lang="ts">
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from '../../features/operations/ServiceInfo.vue'
const id = ref('')
const { screen, allowed, checking, error, retry } = useProtectedScreen()
onLoad(query => { id.value = query?.id ?? '' })
</script>
<template>
  <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
  <Screen v-if="allowed" ref="screen" :id="id" />
</template>
