<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { operationsApi } from './api'
import { useHomeDisplay } from './use-home-display'
import { useHomeOverlay } from './use-home-overlay'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import HomeBannerCarousel from './HomeBannerCarousel.vue'
import SchoolGroupQr from './SchoolGroupQr.vue'
import HomePopups from './HomePopups.vue'
import { homeForeground } from '../../app/home-foreground'
import HomeEntries from './HomeEntries.vue'
import HomeShortcuts from './HomeShortcuts.vue'
const overlay = useHomeOverlay()
const { active, entry, offset, snapshot, error, show: showDisplay, hide: hideDisplay, refresh: refreshDisplay } = useHomeDisplay({
  school: () => schoolContext.id, user: () => session.user?.id, scope: scopeKey,
  load: (school, force, scope) => operationsApi.display(school, force, scope),
})
// Native prop observers update children synchronously. Keep the empty value
// stable across renders so banner reconciliation cannot reschedule its parent.
const banners = computed(() => snapshot.value?.banners ?? [])
const shortcuts = shallowRef<InstanceType<typeof HomeShortcuts>>()
const entriesVisible = ref(false), servicesVisible = ref(false)
const autoEnabled = ref(true)
let lastBackground = homeForeground.backgroundCount
function show() {
  if (!active.value) {
    autoEnabled.value = lastBackground === homeForeground.backgroundCount
    lastBackground = homeForeground.backgroundCount
    void shortcuts.value?.show()
  }
  return showDisplay(!active.value)
}
function refresh() {
  if (!active.value) return Promise.resolve()
  void shortcuts.value?.refresh()
  return refreshDisplay()
}
function hide() { overlay.reset(); hideDisplay(); shortcuts.value?.hide() }
const stop = onScopeChange(hide)
watch(() => session.user?.id, hide, { flush: 'sync' })
onUnmounted(() => { stop(); hide() })
defineExpose({ show, hide, refresh, obscured: overlay.obscured })
</script>
<template>
  <view>
    <HomeBannerCarousel :banners="banners" :active="active" :entry="entry" :offset="offset" :overlay="overlay" />
    <HomePopups v-if="snapshot?.home_popups !== undefined" :snapshot="snapshot" :active="active" :auto-enabled="autoEnabled" :entry="entry" :offset="offset" :overlay="overlay" @refresh="refresh" />
    <SchoolGroupQr v-else :qrcode="snapshot?.qrcode ?? null" :snapshot-ready="!!snapshot" :active="active" :entry="entry" :offset="offset" :overlay="overlay" />
    <view :class="{ 'home-entry-card': entriesVisible || servicesVisible }">
      <HomeEntries :config="snapshot?.home_entries" :active="active" :offset="offset" :overlay="overlay" @visibility="entriesVisible = $event" />
      <view v-if="entriesVisible && servicesVisible" class="home-entry-divider" />
      <HomeShortcuts ref="shortcuts" @visibility="servicesVisible = $event" />
    </view>
    <view v-if="error" class="muted" @tap="refresh">展示配置加载失败，点击重试</view>
  </view>
</template>
<style scoped>
.home-entry-card { margin: 8px 0; padding: 5px 7px; background: #fff; border: 1px solid #dbe7df; border-radius: 14px; }
.home-entry-divider { margin: 2px 0; border-top: 1px solid #dbe7df; }
</style>
