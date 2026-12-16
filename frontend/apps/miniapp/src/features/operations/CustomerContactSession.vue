<script setup lang="ts">
import { computed, getCurrentInstance, nextTick, onUnmounted, ref, shallowRef, watch } from 'vue'
import { operationsApi } from './api'
import { imagePath, releaseImages, invalidateImage } from '../media/files'
import { scopeKey, onScopeChange } from '../school-context/context'
import { handlePageError } from '../../shared/use-page'
import { createCustomerContacts, type ContactContext, type ContactKind } from './use-customer-contacts'
import { contactDialogContentHeight, contactDialogLayout } from './contact-dialog-layout'
import type { Display } from './api'
import type { HomeOverlay } from './use-home-overlay'
const props = defineProps<{ overlay?: HomeOverlay }>()
const emit = defineEmits<{ 'retry-prepare': [] }>()
const opening = ref(false)
const previewing = ref(false)
let openingTurn = 0
const imageOwner = {}
let imageSchool = ''
let imageSource = ''
const contacts = createCustomerContacts({
  display: school => operationsApi.display(school, false, scopeKey()),
  image: (school, source) => {
    if (school !== imageSchool || source !== imageSource) releaseImages(imageOwner)
    imageSchool = school; imageSource = source
    return imagePath(school, source, imageOwner, undefined, 'interaction')
  },
  key: scopeKey,
  failure: handlePageError,
  notify: title => uni.showToast({ title, icon: 'none' }),
  preview: async path => {
    const turn = openingTurn
    previewing.value = true
    props.overlay?.previewContact()
    try { await new Promise<void>((resolve, reject) => uni.previewImage({ urls: [path], success: () => resolve(), fail: reject })) }
    finally { if (turn === openingTurn) { previewing.value = false; props.overlay?.returnContact() } }
  },
})
const { state, config, error, failureStage, selected, imageState, path, imageError, title, description, sourceNote } = contacts
const rendered = ref(false)
const imageGeneration = ref(0)
watch([path, selected], () => { rendered.value = false; imageGeneration.value++ }, { flush: 'sync' })
const instance = getCurrentInstance()
const windowSize = shallowRef({ width: 375, height: 640 })
const measurements = shallowRef<{ availableHeight: number; headerHeight: number; footerHeight: number; contentHeight: number }>()
const note = computed(() => config.value?.note?.trim() ? config.value.note : '')
const canPreview = computed(() => imageState.value === 'ready' && rendered.value)
const hasAction = computed(() => canPreview.value || imageState.value === 'error')
const layout = computed(() => {
  const contentHeight = contactDialogContentHeight({ width: windowSize.value.width, description: description.value, sourceNote: sourceNote.value, note: note.value, error: imageState.value === 'error' ? imageError.value : '' })
  const estimated = contactDialogLayout({ windowHeight: windowSize.value.height, contentHeight, hasAction: hasAction.value })
  return contactDialogLayout({ windowHeight: windowSize.value.height, contentHeight: contentHeight + (estimated.inlineAction ? 69 : 0), hasAction: hasAction.value, ...measurements.value })
})
let measurementVersion = 0
let disposed = false
function measureDialog() {
  const turn = ++measurementVersion
  measurements.value = undefined
  if (disposed || !selected.value) return
  try {
    const info = typeof uni.getWindowInfo === 'function' ? uni.getWindowInfo() : uni.getSystemInfoSync()
    if (Number.isFinite(info.windowWidth) && info.windowWidth > 0 && Number.isFinite(info.windowHeight) && info.windowHeight > 0)
      windowSize.value = { width: info.windowWidth, height: info.windowHeight }
  } catch { windowSize.value = { width: 375, height: 640 } }
  const choice = selected.value, scope = scopeKey()
  const current = () => !disposed && turn === measurementVersion && choice === selected.value && scope === scopeKey()
  function measure() {
    void nextTick(() => {
      if (!current() || typeof uni.createSelectorQuery !== 'function') return
      try {
        const query = uni.createSelectorQuery().in(instance?.proxy)
        for (const selector of ['.contact-viewport', '.contact-header', '.contact-footer', '.contact-body-content']) query.select(selector).boundingClientRect()
        query.exec(results => {
          if (!current() || !Array.isArray(results)) return
          const [viewport, header, footer, content] = results as Array<{ height?: number } | null>
          if (![viewport?.height, header?.height, content?.height].every(height => typeof height === 'number' && Number.isFinite(height) && height > 0)) return
          const footerHeight = footer?.height
          const next = { availableHeight: viewport!.height!, headerHeight: header!.height!, footerHeight: typeof footerHeight === 'number' && Number.isFinite(footerHeight) && footerHeight > 0 ? footerHeight : measurements.value?.footerHeight ?? 69, contentHeight: content!.height! }
          const previousInline = layout.value.inlineAction
          measurements.value = next
          if (previousInline !== layout.value.inlineAction) measure()
        })
      } catch { return }
    })
  }
  measure()
}
watch([selected, path, imageState, rendered, note, sourceNote], measureDialog, { flush: 'sync' })
uni.onWindowResize?.(measureDialog)
function imageEvent(event: unknown, failed = false) {
  const dataset = (event as { currentTarget?: { dataset?: { path?: string; generation?: number | string } } })?.currentTarget?.dataset
  if (!path.value || dataset?.path !== path.value || Number(dataset.generation) !== imageGeneration.value) return
  if (failed) {
    const source = selected.value && config.value?.[selected.value]
    if (source) invalidateImage(imageSchool, source)
    contacts.imageFailed()
  } else rendered.value = true
}
const stop = onScopeChange(() => { closeContact(); contacts.reset() })
onUnmounted(() => { disposed = true; measurementVersion++; uni.offWindowResize?.(measureDialog); stop(); closeContact(); contacts.dispose() })
function retry() {
  if (failureStage.value === 'prepare') emit('retry-prepare')
  else void contacts.retry()
}
function closeContact() {
  openingTurn++; opening.value = false; previewing.value = false
  contacts.close(); releaseImages(imageOwner); props.overlay?.closeContact()
}
async function open(kind: ContactKind) {
  if (opening.value || state.value !== 'ready') return
  if (props.overlay && !selected.value && !props.overlay.openContact()) return
  const turn = ++openingTurn
  opening.value = true
  try { await contacts.open(kind) }
  finally {
    if (turn === openingTurn) {
      opening.value = false
      if (!selected.value) props.overlay?.closeContact()
    }
  }
}
watch(selected, value => { if (!value && !opening.value) props.overlay?.closeContact() }, { flush: 'sync' })
function prepare() { closeContact(); contacts.prepare() }
function show(context: ContactContext, snapshot?: Display) { closeContact(); return contacts.show(context, snapshot) }
function hide() { closeContact(); contacts.hide() }
defineExpose({ prepare, show, hide, open, retry, state, error, serviceAvailable: computed(() => !!config.value?.service), obscured: computed(() => opening.value || !!selected.value || previewing.value) })
</script>
<template>
  <view>
    <slot :state="state" :error="error" />
      <view v-if="selected" class="contact-mask" @tap="closeContact" @touchmove.stop.prevent>
        <view class="contact-viewport">
          <view class="contact-dialog" role="dialog" aria-modal="true" :aria-label="title" :style="{ maxHeight: `${layout.maxHeight}px` }" @tap.stop>
            <view class="contact-header">
              <text class="contact-title">{{ title }}</text>
              <button class="contact-close" :aria-label="`关闭${title}弹窗`" @tap="closeContact">×</button>
            </view>
            <scroll-view :key="`${selected}:${imageState}`" scroll-y class="contact-body" :style="{ height: `${layout.bodyHeight}px` }">
              <view class="contact-body-content">
                <text class="contact-description">{{ description }}</text>
                <view v-if="imageState === 'error'" class="contact-error" role="alert"><text>{{ imageError }}</text></view>
                <view v-else class="contact-code">
                  <text v-if="!canPreview" class="contact-loading" role="status">{{ title }}二维码加载中…</text>
                  <image v-if="imageState === 'ready'" :key="path" :src="path" :data-path="path" :data-generation="imageGeneration" :style="{ opacity: rendered ? 1 : 0 }" mode="aspectFit" class="contact-image" :aria-label="`${title}二维码，轻点查看大图`" @load="event => imageEvent(event)" @error="event => imageEvent(event, true)" @tap="canPreview && contacts.preview()" />
                </view>
                <text v-if="sourceNote" class="contact-source">{{ sourceNote }}</text>
                <text v-if="note" class="contact-note">{{ note }}</text>
                <view v-if="hasAction && layout.inlineAction" class="contact-inline-action">
                  <button v-if="canPreview" class="contact-action primary" @tap="contacts.preview">查看大图</button>
                  <button v-else class="contact-action primary" @tap="selected && open(selected)">重试二维码</button>
                </view>
              </view>
            </scroll-view>
            <view v-if="hasAction && !layout.inlineAction" class="contact-footer">
              <button v-if="canPreview" class="contact-action primary" @tap="contacts.preview">查看大图</button>
              <button v-else class="contact-action primary" @tap="selected && open(selected)">重试二维码</button>
            </view>
          </view>
        </view>
      </view>
  </view>
</template>
<style scoped>
.contact-mask{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.5);padding:16px 24rpx calc(16px + env(safe-area-inset-bottom));box-sizing:border-box}
.contact-viewport{width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center}
.contact-dialog{width:640rpx;max-width:100%;max-height:100%;height:auto;min-height:0;flex-shrink:1;display:flex;flex-direction:column;overflow:hidden;background:#fff;border-radius:24rpx;box-sizing:border-box;color:#222}
.contact-header{display:flex;align-items:center;gap:8px;flex-shrink:0;padding:8px 12px 0 20px}
.contact-title{flex:1;min-width:0;font-size:18px;font-weight:600;line-height:1.4;overflow-wrap:anywhere}
.contact-dialog .contact-close{width:44px;min-width:44px;min-height:44px;flex-shrink:0;padding:0;margin:0;border:0;background:transparent;color:#687386;font-size:24px}
.contact-body{min-height:0;flex-shrink:1}
.contact-body-content{padding:4px 20px 12px;box-sizing:border-box}
.contact-description{display:block;margin:0 0 8px;font-size:13px;line-height:1.6;color:#687386}
.contact-code{position:relative;width:400rpx;height:400rpx;max-width:100%;margin:0 auto;background:#fff;display:flex;align-items:center;justify-content:center}
.contact-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.contact-image{width:100%;height:100%}
.contact-error{padding:16px 0;font-size:14px;line-height:1.6;color:#a33e32;overflow-wrap:anywhere}
.contact-source,.contact-note{display:block;margin-top:12px;font-size:12px;line-height:1.6;overflow-wrap:anywhere;white-space:pre-wrap}
.contact-source{color:#507266}
.contact-note{color:#687386}
.contact-footer{flex-shrink:0;border-top:1px solid #edf0f4;padding:12px 20px}
.contact-inline-action{padding-top:12px}
.contact-dialog .contact-action{width:100%;min-height:44px;margin:0;padding:10px 12px;border-radius:10px;background:var(--primary);color:var(--school-theme-text,#fff)}
</style>
