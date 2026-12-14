<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { avatarFile, releaseAvatars } from '../../../../features/miniapp-users/avatar-files'

const props = defineProps<{ source?: string | null; fallback: string }>()
const local = ref('')
const owner = {}
let revision = 0
function clear() { revision++; local.value = ''; releaseAvatars(owner) }
watch(() => props.source, async source => {
  clear()
  const turn = revision
  if (source) try {
    const path = await avatarFile(source, owner)
    if (turn === revision) local.value = path
  } catch { if (turn === revision) local.value = '' }
}, { immediate: true, flush: 'sync' })
onUnmounted(clear)
</script>

<template>
  <view class="message-avatar" aria-hidden="true">
    <image v-if="local" class="message-avatar-image" :src="local" mode="aspectFill" @error="clear" />
    <text v-else>{{ fallback }}</text>
  </view>
</template>

<style scoped>
.message-avatar { width: 30px; height: 30px; flex: none; border-radius: 9px; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #dceee3; color: #194b38; font-size: 12px; font-weight: 700; }
.message-avatar-image { width: 100%; height: 100%; }
</style>
