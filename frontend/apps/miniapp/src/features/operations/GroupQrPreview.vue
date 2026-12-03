<script setup lang="ts">
import ImagePreview from './ImagePreview.vue'
defineProps<{ source: string; title: string }>()
const emit = defineEmits<{ close: [] }>()
</script>
<template><ImagePreview class="group-qr-preview" :source="source" :title="title" image-menu close-label="返回二维码" @close="emit('close')" /></template>
