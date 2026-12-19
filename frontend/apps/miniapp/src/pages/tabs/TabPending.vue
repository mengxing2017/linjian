<script setup lang="ts">
defineProps<{ error: string }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <view class="tab-pending" :role="error ? 'alert' : 'status'">
    <template v-if="error">
      <text>{{ error }}</text>
      <button size="mini" @tap="$emit('retry')">重试</button>
    </template>
    <template v-else>
      <text>正在加载…</text>
      <view class="tab-placeholder" aria-hidden="true" />
      <view class="tab-placeholder" aria-hidden="true" />
    </template>
  </view>
</template>

<style scoped>
.tab-pending { padding: 24rpx; color: #475569; }
.tab-placeholder { height: 96rpx; margin-top: 20rpx; border-radius: 16rpx; background: #edf1f6; }
</style>
