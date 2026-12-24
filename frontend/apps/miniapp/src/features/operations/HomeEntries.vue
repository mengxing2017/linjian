<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { operationsApi, type HomeEntryDisplay, type HomeEntryDisplayItem } from './api'
import { executeBannerAction } from './banner-actions'
import { schoolContext, scopeKey } from '../school-context/context'
import { imagePath, invalidateImage, releaseImages } from '../media/files'
import { executeMiniProgram } from './service-actions'
import type { HomeOverlay } from './use-home-overlay'
import ImagePreview from './ImagePreview.vue'
import ServiceIcon from './ServiceIcon.vue'

const props = defineProps<{config?: HomeEntryDisplay; active: boolean; offset: number; overlay: HomeOverlay}>()
const emit = defineEmits<{ visibility: [visible: boolean] }>()
const items = shallowRef<HomeEntryDisplayItem[]>([]), index = ref(0), touching = ref(false)
const opened = shallowRef<HomeEntryDisplayItem>(), path = ref(''), enlarged = ref(false)
const busy = ref(false), error = ref(''), canRetry = ref(true)
const prepared = shallowRef<{ shortLink: string; expires: number }>()
const pages = computed(() => Array.from({ length: Math.ceil(items.value.length / 3) }, (_, page) => items.value.slice(page * 3, page * 3 + 3)))
const autoplay = computed(() => props.active && props.config?.carousel.autoplay === true && pages.value.length > 1 && !touching.value && !props.overlay.obscured.value)
let deadline: ReturnType<typeof setTimeout> | undefined, linkTimer: ReturnType<typeof setTimeout> | undefined
let origin: { clientX: number; clientY: number } | undefined, moved = false, turn = 0, revision = -1
let owner: object | undefined
let selection: { school: string; scope: string; revision: number } | undefined
const LINK_TTL_MS = 15_000

function clearLink() {
  if (linkTimer) globalThis.clearTimeout(linkTimer)
  linkTimer = undefined
  prepared.value = undefined
}

function releaseImage() {
  if (owner) releaseImages(owner)
  owner = undefined
}

function close() {
  turn++
  if (opened.value) props.overlay.closeEntry(opened.value.id)
  opened.value = undefined; path.value = ''; enlarged.value = false; busy.value = false
  error.value = ''; canRetry.value = true; selection = undefined
  clearLink()
  releaseImage()
}
function reconcile() {
  if (deadline) globalThis.clearTimeout(deadline)
  const now = Date.now() + props.offset
  const next = (props.config?.items ?? []).filter(item => !item.ends_at || Date.parse(item.ends_at) > now)
  if (revision !== (props.config?.revision ?? -1)) { revision = props.config?.revision ?? -1; index.value = 0; close() }
  if (opened.value && (!next.includes(opened.value) || selection?.scope !== scopeKey())) close()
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
function open(item: HomeEntryDisplayItem) {
  if (moved || !props.active || props.overlay.obscured.value || !pages.value[index.value]?.some(entry => entry.id === item.id)) return
  const school = schoolContext.id
  if (item.ends_at && Date.parse(item.ends_at) <= Date.now() + props.offset) return
  if (item.action.kind === 'internal_page') {
    void executeBannerAction(item.action, school).catch(() => uni.showToast({ title: '帖子详情打开失败，请重试', icon: 'none' }))
    return
  }
  if (!props.overlay.openEntry(item.id)) return
  selection = { school, scope: scopeKey(), revision }
  opened.value = item
  void load()
}

function live(request: number, item: HomeEntryDisplayItem) {
  return request === turn && opened.value === item && props.active && selection?.scope === scopeKey()
    && selection.school === schoolContext.id && selection.revision === revision && items.value.includes(item)
    && (!item.ends_at || Date.parse(item.ends_at) > Date.now() + props.offset)
}

function expireLink() {
  clearLink()
  error.value = '跳转准备已过期，请重试'
}

async function load() {
  const item = opened.value, selected = selection
  if (!item || !selected || busy.value || !canRetry.value || !live(turn, item)) return
  const request = ++turn
  error.value = ''; busy.value = true
  try {
    if (item.action.kind === 'image') {
      if (!item.action.image_url) throw new Error('image unavailable')
      const imageOwner = {}; owner = imageOwner
      const local = await imagePath(selected.school, item.action.image_url, imageOwner, undefined, 'interaction')
      if (live(request, item)) path.value = local
      else releaseImages(imageOwner)
    } else if (item.action.kind === 'mini_program') {
      const resolved = await operationsApi.resolveHomeEntry(selected.school, item.id, selected.revision)
      if (!live(request, item)) return
      if (resolved.id !== item.id || resolved.action.kind !== 'mini_program' || !resolved.action.short_link) throw new Error('destination unavailable')
      prepared.value = { shortLink: resolved.action.short_link, expires: Date.now() + LINK_TTL_MS }
      linkTimer = setTimeout(expireLink, LINK_TTL_MS)
    }
  } catch (cause) {
    if (!live(request, item)) return
    if (item.action.kind === 'image') {
      releaseImage()
      error.value = '图片加载失败，请重试'
    } else {
      const status = cause && typeof cause === 'object' && 'status' in cause ? cause.status : undefined
      canRetry.value = status !== 403 && status !== 404 && status !== 409
      error.value = canRetry.value ? '跳转准备失败，请重试' : '入口已变更或不可用，请刷新首页'
    }
  } finally {
    if (live(request, item)) busy.value = false
  }
}

function imageFailed() {
  const item = opened.value
  if (!item || item.action.kind !== 'image' || !path.value || !live(turn, item)) return
  if (item.action.image_url && selection) invalidateImage(selection.school, item.action.image_url)
  releaseImage()
  path.value = ''; enlarged.value = false
  error.value = '图片加载失败，请重试'
}

function confirmJump() {
  const item = opened.value, link = prepared.value, request = turn
  if (!item || !link || busy.value || !live(request, item)) return
  if (link.expires <= Date.now()) { expireLink(); return }
  clearLink(); busy.value = true
  executeMiniProgram(link.shortLink, outcome => {
    if (!live(request, item)) return
    if (outcome === 'api_success' || outcome === 'cancel') { close(); return }
    busy.value = false
    canRetry.value = outcome !== 'unavailable'
    error.value = canRetry.value ? '微信小程序打开失败，请重试' : '当前微信环境不支持打开小程序'
  })
}
watch([() => props.config, () => props.active, () => props.offset, scopeKey], reconcile, { flush:'sync', immediate:true })
onUnmounted(() => { if (deadline) globalThis.clearTimeout(deadline); close() })
</script>

<template>
  <view v-if="pages.length" class="home-entries" aria-label="首页快捷入口">
    <swiper class="entry-swiper" :autoplay="autoplay" :circular="pages.length > 1" :current="index" :interval="(config?.carousel.interval_seconds ?? 5) * 1000" @change="changed" @touchstart="start" @touchmove="move" @touchend="finish" @touchcancel="moved = true; finish()">
      <swiper-item v-for="(page, pageIndex) in pages" :key="pageIndex">
        <view class="entry-row">
          <button v-for="item in page" :key="item.id" class="entry-button lj-button--plain" :aria-label="item.title + (item.promoted ? '，推广' : '')" @tap.stop="open(item)">
            <ServiceIcon :visual="item.icon_visual" :label="item.title" />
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
        <scroll-view scroll-y class="entry-content">
          <template v-if="opened.action.kind === 'image'">
            <image v-if="path" :src="path" class="entry-art" mode="aspectFit" @tap="enlarged = true" @error="imageFailed" />
            <text v-else-if="busy">图片加载中…</text><text v-if="opened.action.description">{{ opened.action.description }}</text>
          </template>
          <template v-else-if="opened.action.kind === 'mini_program'">
            <text>即将打开「{{ opened.action.target_title }}」，服务由对方小程序提供。</text>
            <text v-if="busy && !prepared">正在准备打开…</text>
          </template>
          <text v-if="error">{{ error }}</text>
        </scroll-view>
        <view v-if="opened.action.kind === 'mini_program' || (error && canRetry)" class="entry-actions">
          <button v-if="opened.action.kind === 'mini_program'" class="entry-action" size="mini" :disabled="busy || !prepared" @tap="confirmJump">确认打开</button>
          <button v-if="error && canRetry" class="entry-action" size="mini" @tap="load">重试</button>
        </view>
      </view>
    </view>
  </view>
</template>

<style scoped>
.entry-swiper { height: 72px; }
.entry-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-auto-rows: 72px; gap: 4px; }
.entry-button { position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; width: 100%; min-width: 0; min-height: 44px; height: 100%; margin: 0; padding: 2px 4px; box-sizing: border-box; background: #f4f8f5; border: 0; border-radius: 10px; font-size: 12px; font-weight: 650; line-height: 16px; color: #182d27; }
.entry-button::after, .entry-page::after { border: 0; }
.entry-title { min-width: 0; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
.promotion { position: absolute; right: 3px; top: 2px; padding: 1px 3px; color: #754310; background: #fff0d9; border-radius: 4px; font-size: 9px; }
.entry-pages { display: flex; flex-wrap: wrap; justify-content: center; }
.entry-page { display: flex; justify-content: center; align-items: center; flex: 0 0 44px; width: 44px; min-width: 44px; height: 44px; min-height: 44px; margin: 0; padding: 0; border: 0; }
.entry-page-dot { width: 5px; height: 5px; border-radius: 8px; background: #80988c; }
.entry-page.current .entry-page-dot { width: 14px; background: #185d48; }
.entry-mask { position: fixed; inset: 0; z-index: 117; display: flex; align-items: center; justify-content: center; padding: 12px; background: #14213977; }
.entry-dialog { display: flex; flex-direction: column; gap: 8px; width: 100%; max-width: 480px; max-height: 84vh; box-sizing: border-box; padding: 12px; border-radius: 12px; background: white; color: #142139; overflow-wrap: anywhere; }
.entry-header { display: flex; flex: none; align-items: center; justify-content: space-between; gap: 8px; font-weight: 700; }
.entry-close { flex: none; min-height: 44px; margin: 0; }
.entry-content { min-height: 0; max-height: 56vh; }
.entry-actions { display: flex; flex: none; flex-wrap: wrap; gap: 8px; }
.entry-action { min-height: 44px; }
.entry-art { display: block; width: 100%; height: 180px; max-height: 42vh; }
@media (max-width: 275px) {
  .entry-swiper { height: 148px; }
  .entry-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
