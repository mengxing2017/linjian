<script setup lang="ts">
defineProps<{ src: string; label: string }>()
const emit = defineEmits<{ error: [url: string] }>()
</script>
<template>
  <image class="site-logo-image" :src="src" mode="aspectFit" :aria-label="label" @error="emit('error', src)" />
</template>
<style scoped>
.site-logo-image { width: 112rpx; height: 112rpx; flex-shrink: 0; }
</style>
