<script setup lang="ts">
import { shallowRef } from 'vue'
import { navigate } from '../../shared/use-page'
import LegalLinks from '../legal-documents/LegalLinks.vue'
const policies = shallowRef<InstanceType<typeof LegalLinks>>()
defineExpose({ show: () => policies.value?.show(), hide: () => policies.value?.hide() })
</script>
<template>
  <view class="page compact-page">
    <view class="card menu lj-control-stack">
      <text class="heading">账号与安全</text>
      <text>退出登录保留账号；永久注销不可恢复。</text>
      <LegalLinks ref="policies" inline />
      <button open-type="contact">联系平台：申诉与个人信息申请</button>
    </view>
    <view class="card menu lj-control-stack">
      <text class="error">危险操作</text>
      <text class="muted">进入下一页阅读注销后果并验证本人后，才能提交注销。</text>
      <button class="danger" @tap="navigate('/pages/user/cancellation')">注销账号</button>
    </view>
  </view>
</template>
