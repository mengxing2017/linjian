<script setup lang="ts">
import type { createServiceNavigation } from './service-navigation'
defineProps<{ navigation: ReturnType<typeof createServiceNavigation> }>()
</script>

<template>
  <view v-if="navigation.panel.value" class="navigation-overlay" @tap.stop="navigation.close()" @touchmove.stop.prevent>
    <view class="navigation-panel" @tap.stop>
      <text class="navigation-title">{{ navigation.panel.value.phase === 'failed' ? '未能打开' + navigation.panel.value.item.title : navigation.panel.value.phase === 'unavailable' ? '服务暂不可用' : navigation.panel.value.item.title }}</text>
      <text v-if="navigation.panel.value.phase === 'loading'" class="navigation-status">正在准备…</text>
      <view class="navigation-actions">
        <button class="lj-button--multiline navigation-action" @tap="navigation.close()">关闭</button>
        <button v-if="navigation.panel.value.phase !== 'unavailable'" class="lj-button--multiline navigation-action navigation-primary"
          :disabled="navigation.panel.value.phase === 'loading'" @tap="navigation.open(navigation.panel.value.item)">
          {{ navigation.panel.value.phase === 'failed' ? '重试' : '打开小程序' }}
        </button>
      </view>
    </view>
  </view>
</template>

<style scoped>
.navigation-overlay { position: fixed; inset: 0; z-index: 1200; display: flex; align-items: flex-end; background: #15223880; }
.navigation-panel { display: flex; flex-direction: column; gap: 12rpx; width: 100%; padding: 28rpx 24rpx calc(24rpx + env(safe-area-inset-bottom)); border-radius: 30rpx 30rpx 0 0; background: #fff; }
.navigation-title { font-size: 34rpx; font-weight: 700; overflow-wrap: anywhere; }
.navigation-status { color: #52657d; }
.navigation-actions { display: flex; gap: 16rpx; margin-top: 12rpx; }
.navigation-actions .navigation-action { flex: 1; min-width: 0; margin: 0; }
.navigation-primary { background: #24528b; color: #fff; }
</style>
