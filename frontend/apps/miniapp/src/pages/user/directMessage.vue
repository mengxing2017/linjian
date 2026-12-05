<script setup lang="ts">
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useProtectedScreen } from '../../app/page-lifecycle'
import { schoolTheme } from '../../features/school-context/theme'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from '../../features/direct-messages/Conversation.vue'
const id = ref('')
onLoad(query => { id.value = String(query?.id ?? '') })
const { screen, allowed, checking, error, retry } = useProtectedScreen(false, () => false, true)
</script>
<template><view :style="schoolTheme"><PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" /><Screen v-if="allowed" ref="screen" :id="id" /></view></template>
