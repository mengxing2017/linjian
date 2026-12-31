<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { onHide, onPageScroll, onReady, onShow } from '@dcloudio/uni-app'
import { schoolThemeStyle } from '../../features/school-context/theme'
import { visibleSchoolDisplay } from '../../features/school-context/school-display-cache'
import { session } from '../../features/identity/session'
import { schoolContext } from '../../features/school-context/context'
import HomeTopbar from '../../features/school-context/HomeTopbar.vue'
import { homeTopbarLayout } from '../../shared/home-topbar-layout'
import { navigate } from '../../shared/use-page'
import { useProtectedScreen } from '../../app/page-lifecycle'
import TabPending from './TabPending.vue'
const { screen, allowed, error, retry } = useProtectedScreen(true)
import Screen from '../../features/community/Feed.vue'
const display = computed(() => allowed.value && session.ready
  ? visibleSchoolDisplay(session.user?.id, session.user?.bound_school_id ?? '') ?? (schoolContext.loaded ? schoolContext.school : undefined)
  : undefined)
const schoolLogo = computed(() => {
  const school = schoolContext.school
  if (!allowed.value || !session.ready || !schoolContext.loaded || !school?.logo_url || school.id !== session.user?.bound_school_id) return
  return { school: school.id, revision: school.revision }
})
const layout = ref(homeTopbarLayout())
const showBackTop = ref(false)
const returningTop = ref(false)
const feedScrolled = ref(false)
let scrollTop = 0
let threshold = 480
let visibilityTurn = 0
let visible = true
let measured = false
let pendingMeasure: ReturnType<typeof setTimeout> | undefined
const onWindowResize = () => { measured = false; scheduleMeasure() }
function measureTopbar() {
  if (!visible) return
  let window
  let capsule
  try { window = uni.getWindowInfo() } catch { window = undefined }
  const height = window?.windowHeight
  threshold = typeof height === 'number' && Number.isFinite(height) && height > 0 ? Math.max(480, height * .8) : 480
  showBackTop.value = visible && allowed.value && scrollTop >= threshold
  try { capsule = uni.getMenuButtonBoundingClientRect() } catch { capsule = undefined }
  if (!window && !capsule) return
  const next = homeTopbarLayout(window, capsule)
  if (next.statusBarHeight !== layout.value.statusBarHeight || next.rowHeight !== layout.value.rowHeight || next.rightInset !== layout.value.rightInset) layout.value = next
  measured = true
}
function scheduleMeasure() {
  if (measured || pendingMeasure !== undefined || !visible) return
  pendingMeasure = setTimeout(() => {
    pendingMeasure = undefined
    measureTopbar()
  }, 0)
}
function search() {
  if (visible && allowed.value && schoolContext.loaded && schoolContext.school) navigate('/pages/index/search')
}
function backTop() {
  if (!visible || !allowed.value || !showBackTop.value || returningTop.value) return
  const turn = visibilityTurn
  returningTop.value = true
  const duration = typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 250
  void uni.pageScrollTo({ scrollTop: 0, duration, complete: () => { if (turn === visibilityTurn) returningTop.value = false } })
}
onPageScroll(event => {
  if (!visible || !Number.isFinite(event.scrollTop)) return
  scrollTop = Math.max(0, event.scrollTop)
  ;(screen.value as InstanceType<typeof Screen> | undefined)?.scroll?.(scrollTop)
  feedScrolled.value = scrollTop > layout.value.totalHeight
  showBackTop.value = allowed.value && scrollTop >= threshold
  if (scrollTop === 0) returningTop.value = false
})
watch([allowed, () => schoolContext.id], () => { visibilityTurn++; returningTop.value = false; showBackTop.value = false; feedScrolled.value = false; scrollTop = 0 })
onShow(() => {
  visible = true
  showBackTop.value = allowed.value && scrollTop >= threshold
  scheduleMeasure()
  if (typeof uni.createSelectorQuery !== 'function') return
  const turn = ++visibilityTurn
  uni.createSelectorQuery().selectViewport().scrollOffset(result => {
    if (turn !== visibilityTurn || !visible || !result || Array.isArray(result) || typeof result.scrollTop !== 'number' || !Number.isFinite(result.scrollTop)) return
    scrollTop = result.scrollTop
    feedScrolled.value = scrollTop > layout.value.totalHeight
    showBackTop.value = allowed.value && scrollTop >= threshold
  }).exec()
})
measureTopbar()
onReady(scheduleMeasure)
onHide(() => { visible = false; visibilityTurn++; returningTop.value = false; showBackTop.value = false; if (pendingMeasure !== undefined) { globalThis.clearTimeout(pendingMeasure); pendingMeasure = undefined } })
uni.onWindowResize?.(onWindowResize)
onUnmounted(() => { visible = false; visibilityTurn++; if (pendingMeasure !== undefined) { globalThis.clearTimeout(pendingMeasure); pendingMeasure = undefined }; uni.offWindowResize?.(onWindowResize) })
</script>
<template>
  <view class="root-page" :style="schoolThemeStyle(display)">
    <HomeTopbar :school="display" :logo="schoolLogo" :layout="layout" @search="search" />
    <view class="home-topbar-spacer" :style="{ height: `${layout.totalHeight}px` }" aria-hidden="true" />
    <TabPending v-if="!allowed" :error="error" @retry="retry" />
    <Screen v-if="allowed" ref="screen" initial="feed" home-page :sticky-top="layout.totalHeight" :show-back-top="showBackTop" :returning-top="returningTop" :feed-scrolled="feedScrolled" @back-top="backTop" />
  </view>
</template>
