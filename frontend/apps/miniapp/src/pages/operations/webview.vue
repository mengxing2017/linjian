<script setup lang="ts">
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useProtectedScreen } from '../../app/page-lifecycle'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from '../../features/operations/ServiceWebview.vue'
const id = ref(''), channel = ref(''), version=ref(''),click=ref('')
const { screen, allowed, checking, error, retry } = useProtectedScreen()
onLoad(query => { id.value = query?.id ?? ''; channel.value = query?.channel ?? '';version.value=query?.version??'';click.value=query?.click??'' })
</script>
<template>
  <PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" />
  <Screen v-if="allowed" ref="screen" :id="id" :channel="channel" :version="version" :click="click" />
</template>
