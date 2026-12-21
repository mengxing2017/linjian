<script setup lang="ts">
import { ref, watch } from 'vue'
import { brandingImageUrl } from '../../../../features/site/api'
import { siteState } from '../../../../features/site/state'
defineProps<{ compact?: boolean }>()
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
  <view class="login-shell" :class="{ 'login-shell-compact': compact }">
    <view class="login-cover">
      <image class="login-cover-image" :src="background" mode="aspectFill" @error="resetBackground" />
      <view class="login-cover-mask" />
      <view class="login-hero"><slot name="hero" /></view>
    </view>
    <view class="login-content"><slot /></view>
  </view>
</template>
<style scoped>
.login-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: #fbfaf4;
  color: #17362f;
}
.login-cover {
  position: relative;
  overflow: hidden;
  flex: 1 0 auto;
  min-height: min(320px, 50vh);
  background: #b3ddd0;
}
.login-cover-image,
.login-cover-mask {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.login-cover-mask {
  background: linear-gradient(180deg, #b3ddd0 0%, #bce4d4a8 28%, transparent 52%, transparent 78%, #fbfaf4 100%);
}
.login-hero {
  position: relative;
  max-width: 440px;
  margin: 0 auto;
  padding: 22px 18px;
  box-sizing: border-box;
}
.login-content {
  position: relative;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: 100%;
  max-width: 440px;
  margin: 0 auto;
  padding: 8px 16px calc(10px + env(safe-area-inset-bottom));
}
.login-shell-compact { min-height: 100%; flex: 1; }
.login-shell-compact .login-cover { flex: 0 0 auto; min-height: 0; }
.login-shell-compact .login-cover-mask { background: linear-gradient(90deg, #e0f2e8 2%, #e0f2e8ef 43%, #e0f2e855 100%); }
.login-shell-compact .login-hero { padding: 12px 16px 29px; }
.login-shell-compact .login-content { flex: 1; margin-top: -18px; padding: 0 12px calc(10px + env(safe-area-inset-bottom)); }
</style>
