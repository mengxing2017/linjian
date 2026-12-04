<script setup lang="ts">
import { computed, shallowRef, onUnmounted, watch } from 'vue'
import { operationsApi } from './api'
import { useHomeDisplay } from './use-home-display'
import { useHomeOverlay } from './use-home-overlay'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import HomeBannerCarousel from './HomeBannerCarousel.vue'
import SchoolGroupQr from './SchoolGroupQr.vue'
const emit = defineEmits<{ qrcodeAvailable: [available: boolean] }>()
const group = shallowRef<InstanceType<typeof SchoolGroupQr>>()
const overlay = useHomeOverlay()
const { active, entry, offset, snapshot, error, show, hide: hideDisplay, refresh } = useHomeDisplay({
  school: () => schoolContext.id, user: () => session.user?.id, scope: scopeKey,
  load: (school, force, scope) => operationsApi.display(school, force, scope),
})
// Native prop observers update children synchronously. Keep the empty value
// stable across renders so banner reconciliation cannot reschedule its parent.
const banners = computed(() => snapshot.value?.banners ?? [])
function hide() { overlay.reset(); hideDisplay() }
const stop = onScopeChange(hide)
watch(() => session.user?.id, hide, { flush: 'sync' })
onUnmounted(() => { stop(); hide() })
defineExpose({ show, hide, refresh, obscured: overlay.obscured, manual: () => { if (active.value) group.value?.manual() } })
</script>
<template>
  <view>
    <HomeBannerCarousel :banners="banners" :active="active" :entry="entry" :offset="offset" :overlay="overlay" />
    <SchoolGroupQr ref="group" :qrcode="snapshot?.qrcode ?? null" :snapshot-ready="!!snapshot" :active="active" :entry="entry" :offset="offset" :overlay="overlay" @available="emit('qrcodeAvailable', $event)" />
    <view v-if="error" class="muted" @tap="refresh">展示配置加载失败，点击重试</view>
  </view>
</template>
