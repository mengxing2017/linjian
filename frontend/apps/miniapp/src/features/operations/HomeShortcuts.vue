<script setup lang="ts">
import { ref, shallowRef, onUnmounted, getCurrentInstance, nextTick, watch } from 'vue'
import { serviceApi, type EffectiveService } from './api'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import ServiceIcon from './ServiceIcon.vue'
import { executeBannerAction } from './banner-actions'
import { uuid } from './policy'
import { recordInternalServiceClick, sendServiceEvent } from './service-metrics'
import { createServiceNavigation } from './service-navigation'
import ServiceNavigationPanel from './ServiceNavigationPanel.vue'
const items = shallowRef<EffectiveService[]>([])
const hasServices = ref(false), error = ref('')
const emit = defineEmits<{ visibility: [visible: boolean] }>()
watch([hasServices, error], ([available, failure]) => emit('visibility', available || !!failure))
const instance = getCurrentInstance()
let active = false, generation = 0, cycle = '', offset = 0, loadedScope = ''
const observers = new Map<string, ReturnType<typeof uni.createIntersectionObserver>>()
const impressions = new Set<string>()
const navigation = createServiceNavigation('home_shortcut', () => cycle, () => { void show() })
function valid(item: EffectiveService) { return !item.ends_at || Date.parse(item.ends_at) > Date.now() + offset }
function disconnect() {
  for (const observer of observers.values()) observer.disconnect()
  observers.clear()
}
function hide() {
  active = false; loadedScope = ''; error.value = ''; generation++; navigation.reset()
  items.value = []; hasServices.value = false; disconnect(); impressions.clear()
}
const stop = onScopeChange(hide)
onUnmounted(() => { stop(); hide() })
async function show() {
  if (!schoolContext.id || !session.user) return
  if (!active) cycle = uuid()
  active = true
  error.value = ''
  disconnect()
  const scope = scopeKey(), turn = ++generation, school = schoolContext.id
  try {
    const data = await serviceApi.catalog(school)
    if (!active || scope !== scopeKey() || turn !== generation) return
    loadedScope = scope
    const timestamp = Date.parse(data.server_time)
    if (Number.isFinite(timestamp)) offset = timestamp - Date.now()
    items.value = data.featured.filter(valid).slice(0, 3)
    hasServices.value = data.items.length > 0 || items.value.length > 0
  } catch {
    if (!active || scope !== scopeKey() || turn !== generation) return
    items.value = items.value.filter(valid)
    error.value = '服务加载失败，点击重试'
  }
  for (const item of items.value) void observe(item)
}
async function observe(item: EffectiveService) {
  const turn = generation
  await nextTick()
  if (!active || !instance || turn !== generation || observers.has(item.id) || impressions.has(item.id)) return
  const createObserver = uni.createIntersectionObserver as unknown as (
    component: Parameters<typeof uni.createIntersectionObserver>[0],
    options: { nativeMode: true },
  ) => ReturnType<typeof uni.createIntersectionObserver>
  const observer = createObserver(instance.proxy, { nativeMode: true })
  observers.set(item.id, observer)
  observer.relativeToViewport().observe(`#service-${item.id}`, result => {
    if (!active || turn !== generation || result.intersectionRatio <= 0 || !valid(item) || impressions.has(item.id)) return
    impressions.add(item.id)
    navigation.prefetch(item)
    observer.disconnect()
    observers.delete(item.id)
    void sendServiceEvent(schoolContext.id, { event_id: uuid(), resource_id: item.id, event_type: 'view', display_cycle: cycle, occurred_at: new Date(Date.now() + offset).toISOString(), channel: null, target_version_id: null, placement: 'home_shortcut', attempt_id: null })
  })
}
function open(item: EffectiveService) {
  if (!active || loadedScope !== scopeKey() || !items.value.includes(item)) return
  if (!valid(item)) { void show(); return }
  if (item.action.kind === 'internal_page') {
    const school = schoolContext.id
    recordInternalServiceClick(school, item.id, cycle, offset, 'home_shortcut', uuid())
    void executeBannerAction(item.action, school).catch(() => uni.showToast({ title: '页面打开失败', icon: 'none' }))
    return
  }
  navigation.open(item)
}
function more() { uni.navigateTo({ url: '/pages/operations/services' }) }
defineExpose({ show, hide, refresh: show })
</script>
<template>
  <view><view v-if="error" @tap="show">{{ error }}</view><view v-if="hasServices" class="services-home">
    <view class="services-grid" aria-label="校园服务"><button v-for="item in items" :id="`service-${item.id}`" :key="item.id" class="service-card lj-button--plain" :aria-label="item.title + (item.action.kind === 'external' ? '，第三方小程序' : '')" @tap="open(item)">
      <ServiceIcon :name="item.icon" :visual="item.icon_visual" :label="item.title" />
      <text class="service-title">{{ item.title }}{{ item.action.kind === 'external' ? ' ↗' : '' }}</text>
    </button><button class="service-card lj-button--plain" @tap="more"><ServiceIcon name="service" label="更多服务" /><text class="service-title">更多服务</text></button></view>
  </view><ServiceNavigationPanel :navigation="navigation" /></view>
</template>
<style scoped>
.services-grid { display: flex; justify-content: space-evenly; gap: 2px; }
.service-card { display: flex; flex: 0 0 calc((100% - 6px) / 4); align-items: center; flex-direction: column; justify-content: center; gap: 2px; min-height: 44px; width: calc((100% - 6px) / 4); min-width: 0; margin: 0; padding: 3px 2px; box-sizing: border-box; line-height: 16px; border: 0; background: transparent; color: #182d27; font-size: 12px; font-weight: 650; }
.service-card::after { border: 0; }
.service-title { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
