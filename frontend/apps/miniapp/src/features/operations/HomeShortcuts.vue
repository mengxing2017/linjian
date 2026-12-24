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
import { displayDenied } from '../../shared/display-snapshots'
const items = shallowRef<EffectiveService[]>([])
type Card = Pick<EffectiveService, 'id' | 'title' | 'icon_visual'> & { expires: number }
const preview = shallowRef<Card[]>([])
let snapshot: { scope: string; expires: number; cards: Card[] } | undefined
let previewTimer: ReturnType<typeof setTimeout> | undefined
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
function pause() {
  active = false; loadedScope = ''; error.value = ''; generation++; navigation.reset()
  showPreview(JSON.stringify([scopeKey(), session.user?.id, schoolContext.id]))
  items.value = []; hasServices.value = preview.value.length > 0; disconnect(); impressions.clear()
}
function hide() { snapshot = undefined; pause() }
const stop = onScopeChange(() => { snapshot = undefined; hide() })
onUnmounted(() => { stop(); hide() })
function clearPreview() { globalThis.clearTimeout(previewTimer); preview.value = [] }
function showPreview(scope: string) {
  clearPreview()
  const now = Date.now(), cached = snapshot
  if (!cached || cached.scope !== scope || cached.expires <= now) return
  preview.value = cached.cards.filter(card => card.expires > now)
  const until = Math.min(cached.expires, ...preview.value.map(card => card.expires))
  if (preview.value.length) previewTimer = setTimeout(() => { showPreview(scope); hasServices.value = preview.value.length > 0 }, until - now)
}
async function show() {
  if (!schoolContext.id || !session.user) return
  if (!active) cycle = uuid()
  active = true
  error.value = ''
  disconnect()
  const scope = scopeKey(), turn = ++generation, school = schoolContext.id
  const account = session.user.id, displayScope = JSON.stringify([scope, account, school])
  const current = () => active && scope === scopeKey() && turn === generation && account === session.user?.id && school === schoolContext.id
  loadedScope = ''; items.value = []
  navigation.reset()
  showPreview(displayScope)
  hasServices.value = preview.value.length > 0
  try {
    const data = await serviceApi.catalog(school)
    if (!current()) return
    loadedScope = scope
    const timestamp = Date.parse(data.server_time)
    offset = Number.isFinite(timestamp) ? timestamp - Date.now() : 0
    items.value = data.featured.filter(valid).slice(0, 3)
    const expires = Date.now() + 5 * 60_000
    snapshot = Number.isFinite(timestamp) ? { scope: displayScope, expires, cards: items.value.map(({ id, title, icon_visual, ends_at }) => ({
      id, title, icon_visual, expires: ends_at ? Math.min(expires, Date.parse(ends_at) - offset) : expires,
    })) } : undefined
    clearPreview()
    hasServices.value = data.items.length > 0 || items.value.length > 0
  } catch (cause) {
    if (!current()) return
    if (displayDenied(cause)) { snapshot = undefined; clearPreview(); hasServices.value = false }
    if (!preview.value.length) error.value = '服务加载失败，点击重试'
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
defineExpose({ show, hide, pause, refresh: show })
</script>
<template>
  <view><view v-if="error" @tap="show">{{ error }}</view><view v-if="preview.length" class="services-home">
    <view class="services-grid" aria-label="校园服务"><view v-for="item in preview" :key="item.id" class="service-card" aria-disabled="true"><ServiceIcon :visual="item.icon_visual" :label="item.title" /><text class="service-title">{{ item.title }}</text></view></view>
  </view><view v-else-if="hasServices" class="services-home">
    <view class="services-grid" aria-label="校园服务"><button v-for="item in items" :id="`service-${item.id}`" :key="item.id" class="service-card lj-button--plain" :aria-label="item.title + (item.action.kind === 'external' ? '，第三方小程序' : '')" @tap="open(item)">
      <ServiceIcon :visual="item.icon_visual" :label="item.title" />
      <text class="service-title">{{ item.title }}{{ item.action.kind === 'external' ? ' ↗' : '' }}</text>
    </button><button class="service-card lj-button--plain" @tap="more"><ServiceIcon :visual="{ version: 2, asset_key: 'grid', tone: 'cyan' }" label="更多服务" /><text class="service-title">更多服务</text></button></view>
  </view><ServiceNavigationPanel :navigation="navigation" /></view>
</template>
<style scoped>
.services-grid { display: flex; flex-wrap: wrap; justify-content: space-evenly; gap: 2px; }
.service-card { display: flex; flex: 0 0 calc((100% - 6px) / 4); align-items: center; flex-direction: column; justify-content: center; gap: 2px; min-height: 44px; width: calc((100% - 6px) / 4); min-width: 0; margin: 0; padding: 3px 2px; box-sizing: border-box; line-height: 16px; border: 0; background: transparent; color: #182d27; font-size: 12px; font-weight: 650; }
.service-card::after { border: 0; }
.service-title { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 359px) {
  .service-card { flex-basis: calc((100% - 2px) / 2); width: calc((100% - 2px) / 2); }
}
</style>
