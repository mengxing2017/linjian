<template>
  <view class="page compact-page"><view class="card menu">
    <text class="heading">账号与安全</text>
    <text>退出登录保留账号；永久注销不可恢复。</text>
    <button @tap="navigate('/pages/user/cancellation')">注销账号</button>
    <button @tap="navigate('/pages/user/policy')">协议与政策</button>
    <button open-type="contact">联系平台：申诉与个人信息申请</button>
  </view></view>
</template>
<script setup lang="ts">
import { navigate } from '../../shared/use-page'
</script>
