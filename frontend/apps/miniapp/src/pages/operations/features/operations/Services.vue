<script setup lang="ts">
import SearchControls from '../../../../shared/SearchControls.vue'
import { computed, ref, shallowRef, onUnmounted, getCurrentInstance, nextTick } from 'vue'
import { serviceApi, type EffectiveService } from '../../../../features/operations/api'
import { schoolContext, scopeKey, requireSchool, onScopeChange } from '../../../../features/school-context/context'
import ServiceIcon from '../../../../features/operations/ServiceIcon.vue'
import { executeResourceAction } from './actions'
import { mergePageWindow, windowStart } from '../../../../shared/page-window'
import PageWindow from '../../../../shared/PageWindow.vue'
import { uuid } from '../../../../features/operations/policy'
import { recordInternalServiceClick, sendServiceEvent } from '../../../../features/operations/service-metrics'
import { createServiceNavigation } from '../../../../features/operations/service-navigation'
import ServiceNavigationPanel from '../../../../features/operations/ServiceNavigationPanel.vue'
const items = shallowRef<EffectiveService[]>([]), search = ref(''), error = ref(''), busy = ref(false), more = ref(false)
const page = ref(1)
let generation = 0, active = false, cycle = '', offset = 0, catalogToken = '', loadedScope = '', appliedSearch = ''
const instance = getCurrentInstance(), observers = new Map<string, ReturnType<typeof uni.createIntersectionObserver>>(), exposed = new Set<string>()
const navigation = createServiceNavigation('more_services', () => cycle, () => { void load() })
const groups = computed(() => {
  const sections = new Map<string, { key: string; title: string; items: EffectiveService[] }>()
  for (const item of items.value) {
    const key = item.category_tag?.id ?? 'other'
    let section = sections.get(key)
    if (!section) {
      section = { key, title: item.category_tag?.name ?? '其他服务', items: [] }
      sections.set(key, section)
    }
    section.items.push(item)
  }
  return [...sections.values()]
})
function disconnect() {
  for (const observer of observers.values()) observer.disconnect()
  observers.clear()
}
function hide() {
  generation++
  active = false
  busy.value = false
  navigation.reset()
  disconnect()
}
function invalidate() {
  hide()
  loadedScope = ''
  items.value = []
  exposed.clear()
}
const stop = onScopeChange(invalidate)
onUnmounted(() => { stop(); invalidate() })
async function load(reset = true, targetPage?: number) {
  if (busy.value && !reset) return
  const turn = ++generation
  active = true
  busy.value = true
  error.value = ''
  try {
    if (!(await requireSchool()) || !active || turn !== generation) return
    const scope = scopeKey(), school = schoolContext.id
    if (reset) appliedSearch = search.value.trim()
    const next = targetPage ?? (reset ? 1 : page.value + 1)
    const replace = reset || windowStart(next) !== windowStart(page.value)
    const value = await serviceApi.catalog(school, { page: next, size: 24, search: appliedSearch })
    if (!active || scope !== scopeKey() || turn !== generation) return
    if (!reset && value.token !== catalogToken) { await load(); return }
    if (replace) { disconnect(); exposed.clear(); navigation.reset(); cycle = uuid() }
    catalogToken = value.token
    loadedScope = scope
    offset = Date.parse(value.server_time) - Date.now()
    items.value = mergePageWindow(reset ? [] : items.value, reset ? 0 : page.value, value.items, next); more.value = value.has_more; page.value = next
    for (const item of items.value) void loaded(item)
  } catch (cause) { if (turn === generation) error.value = cause instanceof Error ? cause.message : '服务加载失败' }
  finally { if (turn === generation) busy.value = false }
}
async function loaded(item: EffectiveService) {
  const turn = generation
  await nextTick()
  if (!active || !instance || turn !== generation || observers.has(item.id) || exposed.has(item.id)) return
  const createObserver = uni.createIntersectionObserver as unknown as (
    component: Parameters<typeof uni.createIntersectionObserver>[0],
    options: { nativeMode: true },
  ) => ReturnType<typeof uni.createIntersectionObserver>
  const observer = createObserver(instance.proxy, { nativeMode: true })
  observers.set(item.id, observer)
  observer.relativeToViewport().observe(`#service-${item.id}`, result => {
    if (!active || observers.get(item.id) !== observer || result.intersectionRatio <= 0) return
    observer.disconnect()
    observers.delete(item.id)
    if (item.ends_at && Date.parse(item.ends_at) <= Date.now() + offset) return
    navigation.prefetch(item)
    if (exposed.has(item.id)) return
    exposed.add(item.id)
    void sendServiceEvent(schoolContext.id, { event_id: uuid(), resource_id: item.id, event_type: 'view', display_cycle: cycle, occurred_at: new Date(Date.now() + offset).toISOString(), channel: null, target_version_id: null, placement: 'more_services', attempt_id: null })
  })
}
function open(item: EffectiveService) {
  if (!active || loadedScope !== scopeKey() || !items.value.includes(item)) return
  if (item.action.kind === 'internal_page') {
    const school = schoolContext.id
    recordInternalServiceClick(school, item.id, cycle, offset, 'more_services', uuid())
    void executeResourceAction(item.action, school).catch(() => uni.showToast({ title: '页面打开失败', icon: 'none' }))
    return
  }
  navigation.open(item)
}
async function show() {
  if (!loadedScope || loadedScope !== scopeKey()) return load()
  active = true
  for (const item of items.value) void loaded(item)
}
defineExpose({ show, hide, refresh: () => load(), loadMore: () => more.value ? load(false) : undefined })
</script>
<template><view class="page services-page">
  <SearchControls v-model="search" placeholder="搜索服务" :disabled="busy" search-label="搜索" @submit="load()" />
  <button v-if="error" class="lj-button--multiline" @tap="load()">{{ error }}，点击重试</button>
  <view v-if="!error && !items.length" class="service-status">{{ busy ? '正在加载…' : appliedSearch ? '没有找到相关服务' : '暂无可用服务' }}</view>
  <PageWindow :page="page" :busy="busy" @previous="target => load(false, target)" />
  <view v-for="group in groups" :key="group.key" class="service-group">
    <text class="service-group-title">{{ group.title }}</text>
    <view class="service-grid">
      <button v-for="item in group.items" :id="`service-${item.id}`" :key="`${cycle}:${item.id}`" class="service-tile" :aria-label="item.title" @tap="open(item)">
        <ServiceIcon :name="item.icon" :visual="item.icon_visual" :label="item.title" />
        <text class="service-name">{{ item.title }}</text>
      </button>
    </view>
  </view>
  <button v-if="more" class="lj-button--multiline" :loading="busy" @tap="load(false)">{{ page % 3 === 0 ? '下一组' : '加载更多' }}</button>
  <ServiceNavigationPanel :navigation="navigation" />
</view></template>
<style scoped>
.services-page { background: #f2f7fa; }
.service-group { padding: 22rpx 20rpx; margin: 0 0 18rpx; border-radius: 28rpx; background: #fff; }
.service-group-title { display: block; margin-bottom: 16rpx; font-size: 32rpx; font-weight: 700; overflow-wrap: anywhere; }
.service-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10rpx; }
.service-tile { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8rpx; width: 100%; min-width: 0; min-height: 56px; margin: 0; padding: 10rpx 4rpx; border: 1px solid #dfebf6; border-radius: 18rpx; background: #edf5fd; color: #152238; font-size: 12px; line-height: 1.45; }
.service-tile::after { border: 0; }
.service-tile:nth-child(4n + 2) { border-color: #e5eddf; background: #f0f6ec; }
.service-tile:nth-child(4n + 3) { border-color: #eee5f6; background: #f5effa; }
.service-tile:nth-child(4n + 4) { border-color: #f4e9db; background: #fdf3e8; }
.service-name { width: 100%; white-space: normal; overflow-wrap: anywhere; }
.service-status { padding: 48rpx 20rpx; text-align: center; color: #52657d; }
@media (max-width: 359px) {
  .service-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
