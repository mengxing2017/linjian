<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import AvatarImage from '../../shared/AvatarImage.vue'
import { avatarFile, releaseAvatars } from './avatar-files'
import { onScopeChange } from '../school-context/context'
const props = withDefaults(defineProps<{ source?: string | null; size?: number }>(), { size: 120 })
const local = ref('')
const owner = {}
let generation = 0
const stop = onScopeChange(() => {
  generation++
  releaseAvatars(owner)
  local.value = ''
})
onUnmounted(() => {
  generation++
  releaseAvatars(owner)
  stop()
})
watch(
  () => props.source,
  async (url) => {
    const turn = ++generation
    releaseAvatars(owner)
    local.value = ''
    if (url)
      try {
        const path = await avatarFile(url, owner)
        if (turn === generation) local.value = path
      } catch {
        /* Default avatar also covers a revoked private asset. */
      }
  },
  { immediate: true },
)
</script>
<template><AvatarImage :source="local" :size="size" /></template>
