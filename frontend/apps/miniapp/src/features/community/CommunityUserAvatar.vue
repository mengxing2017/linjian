<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import AvatarImage from '../../shared/AvatarImage.vue'
import { userAvatarFile, releaseUserAvatars } from './user-avatar-files'
import { onScopeChange } from '../school-context/context'
const props = withDefaults(defineProps<{ source?: string | null; size?: number }>(), { size: 112 })
const local = ref(''), owner = {}
let generation = 0
function clear() { generation++; local.value = ''; releaseUserAvatars(owner) }
const stop = onScopeChange(clear)
watch(() => props.source, async source => {
  clear()
  const turn = generation
  if (source) try { const path = await userAvatarFile(source, owner); if (turn === generation) local.value = path } catch { if (turn === generation) local.value = '' }
}, { immediate: true })
onUnmounted(() => { clear(); stop() })
</script>
<template><AvatarImage :source="local" :size="size" @failed="clear" /></template>
