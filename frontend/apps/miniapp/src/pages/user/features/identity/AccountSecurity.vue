<script setup lang="ts">
import { shallowRef } from 'vue'
import { navigate } from '../../../../shared/use-page'
import LegalLinks from '../../../../features/legal-documents/LegalLinks.vue'
import AppIcon from '../../../../shared/AppIcon.vue'
const policies = shallowRef<InstanceType<typeof LegalLinks>>()
defineExpose({ show: () => policies.value?.show(), hide: () => policies.value?.hide() })
</script>
<template>
  <view class="page security-page">
    <text class="security-intro">退出登录保留账号；永久注销不可恢复。</text>
    <view class="security-group">
      <text class="security-group-title">协议与政策</text>
      <view class="card security-card"><LegalLinks ref="policies" inline layout="rows" /></view>
    </view>
    <view class="security-group">
      <text class="security-group-title">帮助与申诉</text>
      <view class="card security-card">
        <button class="security-action" open-type="contact">
          <view class="security-copy"><text class="security-action-title">联系平台</text><text class="security-hint">申诉与个人信息申请</text></view>
          <AppIcon name="next" :size="28" />
        </button>
      </view>
    </view>
    <view class="security-group">
      <text class="security-group-title">危险操作</text>
      <view class="card security-card">
        <button class="security-action security-danger" @tap="navigate('/pages/user/cancellation')">
          <view class="security-copy"><text class="security-action-title">注销账号</text><text class="security-hint">先阅读注销后果并验证本人</text></view>
          <AppIcon name="next" :size="28" />
        </button>
        <view class="security-divider" />
        <text class="security-hint security-inset">此入口不会立即注销账号。</text>
      </view>
    </view>
  </view>
</template>
<style scoped>
.security-page { display: flex; flex-direction: column; gap: 24rpx; padding: 32rpx; padding-bottom: calc(32rpx + env(safe-area-inset-bottom)); }
.security-intro, .security-hint { display: block; color: #6b7280; font-size: 24rpx; line-height: 1.8; }
.security-group { min-width: 0; }
.security-group-title { display: block; margin: 0 4rpx 12rpx; color: #596980; font-size: 26rpx; }
.security-card { display: flex; flex-direction: column; gap: 12rpx; margin: 0; padding: 28rpx; min-width: 0; }
.security-page .security-action { display: flex; align-items: center; justify-content: space-between; align-self: stretch; width: 100%; min-width: 0; min-height: 44px; box-sizing: border-box; margin: 0; padding: 20rpx 24rpx; gap: 24rpx; text-align: left; white-space: normal; overflow-wrap: anywhere; line-height: 1.6; font-size: 28rpx; border: 0; background: transparent; }
.security-page .security-action::after { border: 0; }
.security-copy { display: flex; flex: 1; flex-direction: column; gap: 4rpx; min-width: 0; }
.security-action-title { font-weight: 500; }
.security-danger .security-action-title { color: #b83b48; }
.security-divider { height: 1rpx; background: #eef1f5; margin: 0; }
.security-inset { padding: 0 24rpx; }
</style>
