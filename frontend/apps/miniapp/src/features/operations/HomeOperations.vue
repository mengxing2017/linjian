<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { operationsApi, type OperationResource } from './api'
import { useHomeDisplay } from './use-home-display'
import { useHomeOverlay } from './use-home-overlay'
import { readCachedBanners, writeCachedBanners } from './home-banner-cache'
import { pruneBannerImages } from '../media/files'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import HomeBannerCarousel from './HomeBannerCarousel.vue'
import HomePopups from './HomePopups.vue'
import { homeForeground } from '../../app/home-foreground'
import HomeEntries from './HomeEntries.vue'
import HomeShortcuts from './HomeShortcuts.vue'
defineProps<{ popupReady: boolean }>()
const overlay = useHomeOverlay()
const { active, entry, offset, snapshot, denied, show: showDisplay, pause: pauseDisplay, hide: hideDisplay, refresh: refreshDisplay } = useHomeDisplay({
  school: () => schoolContext.id, user: () => session.user?.id, scope: scopeKey,
  load: (school, force, scope) => operationsApi.display(school, force, scope),
})
const cachedBanners = shallowRef<OperationResource[]>([])
const banners = computed(() => snapshot.value?.banners ?? cachedBanners.value)
const carousel = shallowRef<InstanceType<typeof HomeBannerCarousel>>()
const shortcuts = shallowRef<InstanceType<typeof HomeShortcuts>>()
const entriesVisible = ref(false), servicesVisible = ref(false)
const autoEnabled = ref(true)
let lastBackground = homeForeground.backgroundCount
function show() {
  if (active.value) return showDisplay()
  if (!schoolContext.id || !session.user?.id) return Promise.resolve()
  if (!denied.value) cachedBanners.value = readCachedBanners(schoolContext.id)
  autoEnabled.value = lastBackground === homeForeground.backgroundCount
  lastBackground = homeForeground.backgroundCount
  void shortcuts.value?.show()
  return showDisplay(true)
}
function refresh() {
  if (!active.value) return Promise.resolve()
  void shortcuts.value?.refresh()
  return refreshDisplay()
}
function hide() { overlay.reset(); hideDisplay(); cachedBanners.value = []; shortcuts.value?.hide() }
function pause() { overlay.reset(); pauseDisplay(); shortcuts.value?.pause() }
const stop = onScopeChange(hide)
watch(() => session.user?.id, hide, { flush: 'sync' })
watch(denied, value => {
  if (!value) return
  cachedBanners.value = []
  writeCachedBanners(schoolContext.id, [])
  shortcuts.value?.hide()
}, { flush: 'sync' })
watch(() => snapshot.value?.banners, value => {
  if (value) writeCachedBanners(schoolContext.id, value)
}, { flush: 'sync' })
watch([() => snapshot.value?.banners, () => carousel.value?.retainedResources], ([value, retained]) => {
  if (value) pruneBannerImages(schoolContext.id, [...value, ...retained ?? []])
}, { flush: 'post' })
onUnmounted(() => { stop(); hide() })
defineExpose({ show, hide: pause, refresh, obscured: overlay.obscured })
</script>
<template>
  <view>
    <HomeBannerCarousel ref="carousel" :banners="banners" :active="active" :entry="entry" :offset="offset" :overlay="overlay" />
    <HomePopups v-if="snapshot?.home_popups !== undefined" :snapshot="snapshot" :active="active" :ready="popupReady" :auto-enabled="autoEnabled" :entry="entry" :offset="offset" :overlay="overlay" @refresh="refresh" />
    <view :class="{ 'home-entry-card': entriesVisible || servicesVisible }">
      <HomeEntries :config="snapshot?.home_entries" :active="active" :offset="offset" :overlay="overlay" @visibility="entriesVisible = $event" />
      <view v-if="entriesVisible && servicesVisible" class="home-entry-divider" />
      <HomeShortcuts ref="shortcuts" @visibility="servicesVisible = $event" />
    </view>
  </view>
</template>
<style scoped>
.home-entry-card { margin: 8px 0; padding: 5px 7px; background: #fff; border: 1px solid #dbe7df; border-radius: 14px; }
.home-entry-divider { margin: 2px 0; border-top: 1px solid #dbe7df; }
</style>
