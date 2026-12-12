<script setup lang="ts">
import { ref, watch } from 'vue'
import { brandingImageUrl } from '../../../../features/site/api'
import { siteState } from '../../../../features/site/state'
const fallback = '/static/images/login-cover.jpg'
const background = ref(fallback)
function resetBackground() {
  background.value = fallback
}
watch(() => siteState.settings.value?.miniapp_login_background_url, path => {
  resetBackground()
  try {
    if (path && /^\/api\/v1\/site-branding\/miniapp-login-background\?v=\d+$/.test(path))
      background.value = brandingImageUrl(path)
  } catch {
    resetBackground()
  }
}, { immediate: true })
</script>
<template>
  <view class="login-shell">
    <image class="login-cover-image" :src="background" mode="aspectFill" @error="resetBackground" />
    <view class="login-cover-mask" />
    <view class="login-content">
      <view class="login-card"><slot /></view>
    </view>
  </view>
</template>
<style scoped>
.login-shell {
  min-height: 100vh;
  position: relative;
  overflow: hidden;
  background: #eff8f7;
}
.login-cover-image,
.login-cover-mask {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.login-cover-mask {
  background: linear-gradient(
    180deg,
    rgba(239, 248, 247, 0.08) 0%,
    rgba(244, 247, 251, 0.26) 52%,
    rgba(91, 143, 249, 0.1) 100%
  );
}
.login-content {
  min-height: 100vh;
  padding: 104rpx 32rpx 164rpx;
  padding-top: calc(env(safe-area-inset-top) + 104rpx);
  padding-bottom: calc(env(safe-area-inset-bottom) + 164rpx);
  box-sizing: border-box;
  display: flex;
  justify-content: center;
  align-items: center;
  position: relative;
}
.login-card {
  box-sizing: border-box;
  width: 100%;
  max-width: 640rpx;
  padding: 52rpx 30rpx 34rpx;
  background: rgba(255, 255, 255, 0.86);
  border: 1rpx solid rgba(255, 255, 255, 0.36);
  border-radius: 24rpx;
  box-shadow: 0 18rpx 48rpx rgba(36, 60, 92, 0.14);
  backdrop-filter: blur(12rpx);
  -webkit-backdrop-filter: blur(12rpx);
}
</style>
