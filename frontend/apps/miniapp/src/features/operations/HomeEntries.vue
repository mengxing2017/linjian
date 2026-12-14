<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { operationsApi, type HomeEntryDisplay, type HomeEntryDisplayItem } from './api'
import { executeBannerAction } from './banner-actions'
import { schoolContext, scopeKey } from '../school-context/context'
import { imagePath, releaseImages } from '../media/files'
import { executeServiceChannel } from './service-actions'
import type { HomeOverlay } from './use-home-overlay'
import ImagePreview from './ImagePreview.vue'
import ServiceIcon from './ServiceIcon.vue'

const props = defineProps<{config?: HomeEntryDisplay; active: boolean; offset: number; overlay: HomeOverlay}>()
const emit = defineEmits<{ visibility: [visible: boolean] }>()
const items = shallowRef<HomeEntryDisplayItem[]>([]), index = ref(0), touching = ref(false)
const opened = shallowRef<HomeEntryDisplayItem>(), path = ref(''), enlarged = ref(false)
const resolving = ref(false)
const pages = computed(() => Array.from({ length: Math.ceil(items.value.length / 3) }, (_, page) => items.value.slice(page * 3, page * 3 + 3)))
const autoplay = computed(() => props.active && props.config?.carousel.autoplay === true && pages.value.length > 1 && !touching.value && !props.overlay.obscured.value)
let deadline: ReturnType<typeof setTimeout> | undefined
let origin: { clientX: number; clientY: number } | undefined, moved = false, turn = 0, revision = -1
let owner: object | undefined

function close() {
  turn++
  if (opened.value) props.overlay.closeEntry(opened.value.id)
  opened.value = undefined; path.value = ''; enlarged.value = false; resolving.value = false
  if (owner) releaseImages(owner)
  owner = undefined
}
function reconcile() {
  if (deadline) globalThis.clearTimeout(deadline)
  const now = Date.now() + props.offset
  const next = props.active ? (props.config?.items ?? []).filter(item => !item.ends_at || Date.parse(item.ends_at) > now) : []
  if (revision !== (props.config?.revision ?? -1)) { revision = props.config?.revision ?? -1; index.value = 0; close() }
  if (opened.value && !next.some(item => item.id === opened.value?.id)) close()
  items.value = next
  emit('visibility', next.length > 0)
  index.value = Math.max(0, Math.min(index.value, Math.ceil(next.length / 3) - 1))
  const nextEnd = Math.min(...next.map(item => item.ends_at ? Date.parse(item.ends_at) : Infinity))
  if (Number.isFinite(nextEnd)) deadline = setTimeout(reconcile, Math.min(nextEnd - now + 1, 2147483647))
}
type Touch = { touches?: Array<{ clientX: number; clientY: number }> }
function start(event: Touch) { origin = event.touches?.[0]; moved = false; touching.value = true }
function move(event: Touch) {
  const point = event.touches?.[0]
  if (point && origin && (Math.abs(point.clientX-origin.clientX)>8 || Math.abs(point.clientY-origin.clientY)>8)) moved = true
}
function finish() { origin = undefined; touching.value = false }
function changed(event: { detail: { current: number; source?: string } }) { index.value = event.detail.current; if (event.detail.source === 'touch') moved = true }
function failure() { uni.showToast({ title: '入口暂不可用', icon: 'none' }) }

async function open(item: HomeEntryDisplayItem) {
  if (moved || !props.active || props.overlay.obscured.value || !pages.value[index.value]?.some(entry => entry.id === item.id)) return
  if (item.action.kind === 'internal_page') { await executeBannerAction(item.action).catch(failure); return }
  if (!props.overlay.openEntry(item.id)) return
  const request = ++turn, school = schoolContext.id, scope = scopeKey(), selectedRevision = revision
  const live = () => request === turn && props.active && scope === scopeKey() && school === schoolContext.id && revision === selectedRevision
      && items.value.some(entry => entry.id === item.id && (!entry.ends_at || Date.parse(entry.ends_at) > Date.now() + props.offset))
  opened.value = item
  try {
    if (item.action.kind === 'image') {
      if (!item.action.image_url) throw new Error('image unavailable')
      const imageOwner = {}; owner = imageOwner
      const local = await imagePath(school,item.action.image_url,imageOwner,undefined,'interaction')
      if (live()) path.value = local
      else releaseImages(imageOwner)
    }
  } catch { if (live()) { close(); failure() } }
}

async function confirmJump() {
  const item = opened.value
  if (!item || item.action.kind !== 'mini_program' || resolving.value) return
  resolving.value = true
  const request = ++turn, school = schoolContext.id, scope = scopeKey(), selectedRevision = revision
  const live = () => request === turn && props.active && scope === scopeKey() && school === schoolContext.id && revision === selectedRevision
  try {
    const resolved = await operationsApi.resolveHomeEntry(school,item.id,selectedRevision)
    if (live()) executeServiceChannel({ key:item.id, label:resolved.action.target_title, action:resolved.action },undefined,outcome => {
      if (!live()) return
      close()
      if (outcome === 'fail') failure()
    })
  } catch { if (live()) { close(); failure() } }
}
watch([() => props.config, () => props.active, () => props.offset], reconcile, { flush:'sync', immediate:true })
onUnmounted(() => { if (deadline) globalThis.clearTimeout(deadline); close() })
</script>

<template>
  <view v-if="pages.length" class="home-entries" aria-label="首页快捷入口">
    <swiper class="entry-swiper" :autoplay="autoplay" :circular="pages.length > 1" :current="index" :interval="(config?.carousel.interval_seconds ?? 5) * 1000" @change="changed" @touchstart="start" @touchmove="move" @touchend="finish" @touchcancel="moved = true; finish()">
      <swiper-item v-for="(page, pageIndex) in pages" :key="pageIndex">
        <view class="entry-row">
          <button v-for="item in page" :key="item.id" class="entry-button lj-button--plain" :aria-label="item.title + (item.promoted ? '，推广' : '')" @tap.stop="open(item)">
            <ServiceIcon namespace="home" :name="item.icon_key" :visual="item.icon_visual" :label="item.title" />
            <text class="entry-title">{{ item.title }}</text><text v-if="item.promoted" class="promotion">推广</text>
          </button>
        </view>
      </swiper-item>
    </swiper>
    <view v-if="pages.length > 1" class="entry-pages" aria-label="快捷入口翻页">
      <button v-for="(_, pageIndex) in pages" :key="pageIndex" class="entry-page lj-button--plain" :class="{ current: index === pageIndex }" :aria-label="`第 ${pageIndex + 1} 页`" :aria-pressed="index === pageIndex" @tap="index = pageIndex"><view class="entry-page-dot" /></button>
    </view>
    <ImagePreview v-if="enlarged && opened && path" :source="path" :title="opened.title" @close="enlarged = false" />
    <view v-else-if="opened" class="entry-mask" @tap.self="close">
      <view class="entry-dialog" role="dialog" aria-modal="true" :aria-label="opened.title" @tap.stop>
        <view class="entry-header"><text>{{ opened.title }}</text><button class="entry-close" size="mini" @tap="close">关闭</button></view>
        <template v-if="opened.action.kind === 'image'">
          <image v-if="path" :src="path" class="entry-art" mode="aspectFit" @tap="enlarged = true" @error="close(); failure()" />
          <text v-else>图片加载中…</text><text v-if="opened.action.description">{{ opened.action.description }}</text>
        </template>
        <template v-else-if="opened.action.kind === 'mini_program'">
          <text>即将打开「{{ opened.action.target_title }}」，服务由对方小程序提供。</text>
          <button size="mini" :disabled="resolving" @tap="confirmJump">确认打开</button>
        </template>
      </view>
    </view>
  </view>
</template>

<style scoped>
.entry-swiper { height: 44px; }
.entry-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; height: 100%; }
.entry-button { position: relative; display: flex; align-items: center; justify-content: center; gap: 3px; width: 100%; min-width: 0; height: 44px; min-height: 44px; margin: 0; padding: 2px; background: #f4f8f5; border: 0; border-radius: 10px; font-size: 12px; font-weight: 650; line-height: 1.2; color: #182d27; }
.entry-button::after, .entry-page::after { border: 0; }
.entry-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.promotion { position: absolute; right: 3px; top: 2px; padding: 1px 3px; color: #754310; background: #fff0d9; border-radius: 4px; font-size: 9px; }
.entry-pages { display: flex; justify-content: center; }
.entry-page { display: flex; justify-content: center; align-items: center; width: 26px; height: 24px; min-height: 24px; margin: 0; padding: 0; border: 0; }
.entry-page-dot { width: 5px; height: 5px; border-radius: 8px; background: #80988c; }
.entry-page.current .entry-page-dot { width: 14px; background: #185d48; }
.entry-mask{position:fixed;inset:0;z-index:117;display:flex;align-items:center;justify-content:center;padding:24rpx;background:#14213977}.entry-dialog{display:grid;gap:14rpx;width:100%;max-width:640rpx;padding:22rpx;border-radius:20rpx;background:white;color:#142139}.entry-header{display:flex;align-items:center;justify-content:space-between;font-weight:700}.entry-close{margin:0}.entry-art{width:100%;height:440rpx}
</style>
