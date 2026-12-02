<script setup lang="ts">
import { navigate } from '../../shared/use-page'
</script>
<template>
  <view class="page compact-page"><view class="card menu">
    <text class="heading">设置</text>
    <button @tap="navigate('/pages/user/accountSecurity')">账号与安全</button>
  </view></view>
</template>
