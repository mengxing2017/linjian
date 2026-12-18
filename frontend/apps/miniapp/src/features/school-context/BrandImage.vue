<script setup lang="ts">
import { getCurrentInstance, onMounted, onUnmounted, ref } from 'vue'
import { brandingFile, invalidateBranding, releaseBranding, retainBranding } from './branding'
import { onScopeChange, scopeKey } from './context'
import { useAvatarDisplay } from '../../shared/use-avatar-display'
const props = defineProps<{
  school: string
  purpose: 'logo' | 'header'
  revision: number
  enabled: boolean
  compact?: boolean
}>()
const inView = ref(false)
const instance = getCurrentInstance()
let observer: ReturnType<typeof uni.createIntersectionObserver> | undefined
onMounted(() => {
  if (props.purpose !== 'header') return
  if (!instance || typeof uni === 'undefined' || typeof uni.createIntersectionObserver !== 'function') { inView.value = true; return }
  observer = uni.createIntersectionObserver(instance.proxy)
  observer.relativeToViewport().observe('.school-brand-viewport', result => {
    if (result.intersectionRatio <= 0) return
    inView.value = true
    observer?.disconnect()
  })
})
onUnmounted(() => observer?.disconnect())
function slot(identity: string | null | undefined): 'logo' | 'header' { return identity?.endsWith(':header') ? 'header' : 'logo' }
const { layers, loaded, failed } = useAvatarDisplay({
  request: () => ({
    source: props.enabled && (props.purpose === 'logo' || inView.value) ? props.school : undefined,
    identity: `${props.school}:${props.purpose}`, version: String(props.revision),
  }),
  load: (item, owner) => brandingFile(item.source, slot(item.identity), Number(item.version), owner),
  retain: (item, path, owner) => retainBranding(item.source, slot(item.identity), Number(item.version), path, owner),
  invalidate: (item, path) => invalidateBranding(item.source, slot(item.identity), Number(item.version), path),
  release: releaseBranding, scope: scopeKey, onScopeChange,
})
</script>
<template>
  <view class="school-brand-viewport" :class="purpose === 'header' ? 'brand-header' : 'school-brand-logo'" :style="purpose === 'logo' && compact ? { width: '64rpx', height: '64rpx' } : undefined">
  <text v-if="purpose === 'logo' && !layers.some(layer => layer.visible)">校</text>
  <image
    v-for="layer in layers"
    :key="layer.id"
    :src="layer.path"
    mode="aspectFill"
    class="school-brand-image"
    :class="{ 'brand-hidden': !layer.visible }"
    @load="loaded(layer.id)"
    @error="failed(layer.id)"
  />
  </view>
</template>
<style scoped>
.brand-header {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0.45;
  pointer-events: none;
}
.school-brand-image { position: absolute; inset: 0; width: 100%; height: 100%; }
.brand-hidden { opacity: 0; }
.school-brand-logo {
  position: relative;
  overflow: hidden;
  width: 96rpx;
  height: 96rpx;
  border-radius: 16rpx;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.2);
}
</style>
