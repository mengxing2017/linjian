<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { brandingImageUrl } from '../../../../features/site/api'
import { siteState } from '../../../../features/site/state'
import { DEFAULT_SITE_LOGO } from '../../../../features/site/state-machine'
import SiteLogoImage from './SiteLogoImage.vue'
defineProps<{ compact?: boolean }>()
const settings = siteState.settings
const failed = ref('')
const name = computed(() => settings.value?.site_name?.trim() ?? '')
const remote = computed(() => {
  const path = settings.value?.miniapp_logo_url
  if (!path) return ''
  try { return brandingImageUrl(path) } catch { return '' }
})
const source = computed(() => remote.value && failed.value !== remote.value ? remote.value : DEFAULT_SITE_LOGO)
watch(remote, () => { failed.value = '' })
function fail(url: string) {
  if (url !== DEFAULT_SITE_LOGO && remote.value === url) failed.value = url
}
</script>
<template>
  <view class="site-brand" :class="{ 'site-brand-compact': compact }">
    <SiteLogoImage :key="source" :src="source" :label="name ? `${name} 标志` : '站点标志'" @error="fail" />
    <text v-if="name" class="site-brand-name">{{ name }}</text>
  </view>
</template>
<style scoped>
.site-brand { display: flex; flex-direction: column; align-items: center; gap: 20rpx; }
.site-brand-name { font-size: 48rpx; font-weight: 700; text-align: center; word-break: break-all; }
.site-brand-compact { flex-direction: row; gap: 8px; }
.site-brand-compact :deep(.site-logo-image) { width: 28px; height: 28px; border-radius: 7px; }
.site-brand-compact .site-brand-name { font-size: 13px; text-align: left; }
</style>
