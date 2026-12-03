<script setup lang="ts">
import ImagePreview from './ImagePreview.vue'
defineProps<{ source: string; title: string }>()
const emit = defineEmits<{ close: [] }>()
</script>
<template><ImagePreview class="banner-preview" :source="source" :title="title" @close="emit('close')" /></template>
