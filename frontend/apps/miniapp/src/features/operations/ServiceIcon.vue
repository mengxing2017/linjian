<script setup lang="ts">
import { computed, ref } from 'vue'
import { iconPath } from '../../shared/icons'

const props = defineProps<{ name: string }>()
const emit = defineEmits<{ load: [] }>()
const origin = (import.meta.env.VITE_LINJIAN_API_BASE_URL ?? '').replace(/\/+$/, '')
const failed = ref('')
const source = computed(() => origin && /^[a-z]+$/.test(props.name) && failed.value !== props.name
  ? `${origin}/api/v1/service-icons/v1/${props.name}.png` : iconPath('service'))
</script>

<template>
  <image :key="source" :src="source" mode="aspectFit" @error="failed = name" @load="emit('load')" />
</template>
