<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue'
import AvatarImage from '../../shared/AvatarImage.vue'
import { onScopeChange } from '../school-context/context'
import { authorAvatarFile, releaseAuthorAvatars, invalidateAuthorAvatar, onAuthorAvatarsCleared } from './author-avatar-files'
const props = withDefaults(defineProps<{ source?: string | null; author?: string | null; version?: string | null; size?: number }>(), { size: 72 })
const local = ref('')
const owner = {}
let generation = 0
function clear() {
  generation++
  local.value = ''
  releaseAuthorAvatars(owner)
}
function failed() {
  if (props.source) invalidateAuthorAvatar(props.source, props.author, props.version)
  clear()
}
const stop = onScopeChange(clear)
onUnmounted(() => { clear(); stop(); stopRefresh() })
async function reload() {
  const { source, author, version } = props
  clear()
  const turn = generation
  if (!source) return
  try {
    const file = await authorAvatarFile(source, author, version, owner)
    if (turn === generation) local.value = file
  } catch { /* A failed avatar never blocks reading or composing content. */ }
}
const stopRefresh = onAuthorAvatarsCleared(() => { void reload() })
watch(() => [props.source, props.author, props.version] as const, reload, { immediate: true })
</script>
<template><AvatarImage :source="local" :size="size" @failed="failed" /></template>
