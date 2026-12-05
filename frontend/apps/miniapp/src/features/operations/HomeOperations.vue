<script setup lang="ts">
import { computed, shallowRef, onUnmounted, watch } from 'vue'
import { operationsApi } from './api'
import { useHomeDisplay } from './use-home-display'
import { useHomeOverlay } from './use-home-overlay'
import { schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import HomeBannerCarousel from './HomeBannerCarousel.vue'
import SchoolGroupQr from './SchoolGroupQr.vue'
import HomeContactActions from './HomeContactActions.vue'
const emit = defineEmits<{ qrcodeAvailable: [available: boolean] }>()
const group = shallowRef<InstanceType<typeof SchoolGroupQr>>()
const contacts = shallowRef<InstanceType<typeof HomeContactActions>>()
const qrcodeAvailable = shallowRef(false)
const overlay = useHomeOverlay()
const { active, entry, offset, snapshot, error, show: showDisplay, hide: hideDisplay, refresh: refreshDisplay } = useHomeDisplay({
  school: () => schoolContext.id, user: () => session.user?.id, scope: scopeKey,
  load: (school, force, scope) => operationsApi.display(school, force, scope),
})
// Native prop observers update children synchronously. Keep the empty value
// stable across renders so banner reconciliation cannot reschedule its parent.
const banners = computed(() => snapshot.value?.banners ?? [])
let contactTurn = 0
let showing: Promise<void> | undefined
async function loadContacts(turn: number) {
  if (turn !== contactTurn || !active.value) return
  if (snapshot.value) await contacts.value?.show({ state: 'ready', school: schoolContext.id }, snapshot.value)
  else await contacts.value?.show({ state: 'error', cause: new Error(error.value || '平台服务加载失败') })
}
function show() {
  if (showing) return showing
  if (active.value) return Promise.resolve()
  const turn = ++contactTurn
  contacts.value?.prepare()
  const pending = showDisplay().then(() => loadContacts(turn)).finally(() => { if (showing === pending) showing = undefined })
  showing = pending
  return pending
}
async function refresh() {
  if (!active.value) return
  const turn = ++contactTurn
  contacts.value?.prepare()
  await refreshDisplay()
  await loadContacts(turn)
}
function hide() { contactTurn++; showing = undefined; contacts.value?.hide(); overlay.reset(); hideDisplay() }
const stop = onScopeChange(hide)
watch(() => session.user?.id, hide, { flush: 'sync' })
onUnmounted(() => { stop(); hide() })
defineExpose({ show, hide, refresh, obscured: overlay.obscured, manual: () => { if (active.value) group.value?.manual() } })
</script>
<template>
  <view>
    <HomeBannerCarousel :banners="banners" :active="active" :entry="entry" :offset="offset" :overlay="overlay" />
    <SchoolGroupQr ref="group" :qrcode="snapshot?.qrcode ?? null" :snapshot-ready="!!snapshot" :active="active" :entry="entry" :offset="offset" :overlay="overlay" @available="qrcodeAvailable = $event; emit('qrcodeAvailable', $event)" />
    <HomeContactActions ref="contacts" :group-available="qrcodeAvailable" :overlay="overlay" @group="active && group?.manual()" />
    <view v-if="error" class="muted" @tap="refresh">展示配置加载失败，点击重试</view>
  </view>
</template>
