<script setup lang="ts">
import { ref, watch } from 'vue'
const props = withDefaults(defineProps<{ source?: string | null; size?: number }>(), { size: 120 })
const emit = defineEmits<{ failed: [] }>()
const failed = ref(false)
function fail() {
  if (failed.value || !props.source) return
  failed.value = true
  emit('failed')
}
watch(() => props.source, () => { failed.value = false })
</script>
<template>
  <image
    :src="!failed && source || '/static/images/avatar.png'"
    mode="aspectFill"
    aria-hidden="true"
    :style="{ width: `${size}rpx`, height: `${size}rpx`, borderRadius: '50%', flexShrink: 0 }"
    @error="fail"
  />
</template>
