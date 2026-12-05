<script setup lang="ts">
import { onUnmounted, ref, shallowRef } from 'vue'
import AppIcon from '../../shared/AppIcon.vue'
import { schoolContext } from '../school-context/context'
import CustomerContactSession from './CustomerContactSession.vue'
import { contactEntries, type ContactContext } from './use-customer-contacts'
import type { Display } from './api'
import type { HomeOverlay } from './use-home-overlay'
defineProps<{ groupAvailable: boolean; overlay: HomeOverlay }>()
const emit = defineEmits<{ group: [] }>()
const session = shallowRef<InstanceType<typeof CustomerContactSession>>()
const entries = contactEntries.filter(entry => entry.kind !== 'join')
const narrow = ref(false)
function resize() {
  try {
    const info = uni.getWindowInfo()
    narrow.value = info.windowWidth < 360 || (uni.getAppBaseInfo?.().hostFontSizeSetting ?? 16) > 16
  } catch { narrow.value = true }
}
resize()
uni.onWindowResize?.(resize)
onUnmounted(() => uni.offWindowResize?.(resize))
function retry() { return session.value?.show({ state: 'ready', school: schoolContext.id }) }
defineExpose({
  prepare: () => session.value?.prepare(),
  show: (context: ContactContext, snapshot?: Display) => session.value?.show(context, snapshot),
  hide: () => session.value?.hide(),
})
</script>
<template>
  <CustomerContactSession ref="session" :overlay="overlay" @retry-prepare="retry">
    <template #default="{ state }">
      <view v-if="groupAvailable || ['preparing', 'loading', 'ready', 'error'].includes(state)" class="home-contact-region">
        <view class="home-contacts" :class="{ 'home-contacts--narrow': narrow, 'home-contacts--pair': !groupAvailable, 'home-contacts--single': !['preparing', 'loading', 'ready'].includes(state) }">
          <button v-if="groupAvailable" class="home-contact home-contact--group lj-button--plain" aria-label="查看校内万人互助群二维码" hover-class="home-contact--pressed" @tap.stop="emit('group')">
            <view class="home-contact-pill"><AppIcon name="join" :size="28" /><text>校内万人互助群</text></view>
          </button>
          <button v-for="entry in state === 'ready' || state === 'preparing' || state === 'loading' ? entries : []" :key="entry.kind" class="home-contact lj-button--plain" :aria-label="`查看${entry.title}二维码`" :disabled="state !== 'ready'" :aria-busy="state !== 'ready'" hover-class="home-contact--pressed" @tap.stop="session?.open(entry.kind)">
            <view class="home-contact-pill"><AppIcon :name="entry.kind" :size="28" /><text>{{ entry.title }}</text></view>
          </button>
        </view>
        <text v-if="state === 'preparing' || state === 'loading'" class="home-contact-status" role="status">平台联系入口加载中…</text>
        <button v-if="state === 'error'" class="home-contact-retry lj-button--plain" @tap="retry">平台联系入口暂未加载，点击重试</button>
      </view>
    </template>
  </CustomerContactSession>
</template>
<style scoped>
.home-contact-region{padding-bottom:6px}
.home-contacts{display:grid;grid-template-columns:minmax(0,1.8fr) minmax(0,1fr) minmax(0,1fr);gap:6px}
.home-contacts--pair{grid-template-columns:repeat(2,minmax(0,1fr))}
.home-contacts--single{grid-template-columns:minmax(0,1fr)}
.home-contacts--narrow:not(.home-contacts--single){grid-template-columns:repeat(2,minmax(0,1fr))}
.home-contacts--narrow .home-contact--group{grid-column:1/-1}
button.home-contact{display:flex;align-items:stretch;justify-content:center;min-width:0;min-height:44px;margin:0;padding:6px 0;border:0;border-radius:999px;background:transparent;color:#394d60;font-size:12px;line-height:18px;overflow:visible}
.home-contact::after,.home-contact-retry::after{border:0}
.home-contact-pill{display:flex;align-items:center;justify-content:center;gap:4px;flex:1;min-width:0;min-height:32px;padding:6px;border:1px solid #d6e3eb;border-radius:999px;background:#fff;box-sizing:border-box}
.home-contact-pill text{white-space:normal;overflow-wrap:anywhere}
.home-contact--group .home-contact-pill{position:relative;isolation:isolate;color:var(--primary);border-color:var(--primary);font-weight:600}
.home-contact--group .home-contact-pill::before{content:'';position:absolute;inset:0;z-index:-1;background:var(--primary);opacity:.06;border-radius:inherit}
.home-contact--pressed .home-contact-pill{background:#edf4f8;border-color:#8db6cc}
.home-contact[disabled]{opacity:.5}
.home-contact-status{display:block;font-size:12px;line-height:18px;color:#687386}
button.home-contact-retry{display:flex;align-items:center;min-height:44px;margin:0;padding:0;border:0;background:transparent;color:var(--primary);font-size:12px;line-height:18px;text-align:left}
</style>
