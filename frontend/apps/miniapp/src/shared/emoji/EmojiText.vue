<script setup lang="ts">
import { emojiOrigin as origin } from './emoji-origin'
import { computed, ref, watch } from 'vue'
import { displaySegments, emojiById } from '@linjian/emoji-data'
const props = defineProps<{ text?: unknown; segments?: unknown }>()
const failed = ref<string[]>([])
const parts = computed(() => displaySegments(props.text, props.segments))
function source(id: string) {
  const item = emojiById.get(id)
  return item && /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin) ? origin + item.path : ''
}
function fail(id: string) { if (!failed.value.includes(id)) failed.value.push(id) }
watch(() => [props.text, props.segments], () => { failed.value = [] })
</script>
<template>
  <view class="platform-emoji-text">
    <template v-for="(part, index) in parts" :key="index">
      <text v-if="part.type === 'text'">{{ part.text }}</text>
      <image v-else-if="source(part.id) && !failed.includes(part.id)" class="platform-emoji" :src="source(part.id)" :aria-label="part.fallback" mode="aspectFit" lazy-load @error="fail(part.id)" />
      <text v-else>{{ part.fallback }}</text>
    </template>
  </view>
</template>
<style scoped>
.platform-emoji-text { display: inline; white-space: inherit; overflow-wrap: anywhere; }
.platform-emoji { display: inline-block; width: 1.25em; height: 1.25em; vertical-align: -0.25em; }
</style>
