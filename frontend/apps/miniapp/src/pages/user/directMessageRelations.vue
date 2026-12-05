<script setup lang="ts">
import { ref } from 'vue'
import { onLoad } from '@dcloudio/uni-app'
import { useProtectedScreen } from '../../app/page-lifecycle'
import { schoolTheme } from '../../features/school-context/theme'
import PageStatus from '../../shared/PageStatus.vue'
import Screen from '../../features/direct-messages/Relationships.vue'
const kind = ref('following')
onLoad(query => { kind.value = String(query?.kind ?? 'following') })
const { screen, allowed, checking, error, retry } = useProtectedScreen()
</script>
<template><view :style="schoolTheme"><PageStatus v-if="!allowed" :busy="checking" :error="error" @retry="retry" /><Screen v-if="allowed" ref="screen" :initial="kind" /></view></template>
