<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import MenuItem from '../../shared/MenuItem.vue'
import AppIcon from '../../shared/AppIcon.vue'
import { documentIcon } from '../../shared/icons'
import { legalTitles, type LegalSummary } from './api'
import { cachedLegalDirectory, readLegalDirectory } from './directory-cache'
import { displayDenied } from '../../shared/display-snapshots'
withDefaults(defineProps<{ inline?: boolean; layout?: 'default' | 'rows' }>(), { inline: false, layout: 'default' })
const documents = ref<Pick<LegalSummary, 'kind'>[]>([])
const error = ref('')
const loading = ref(false)
const loaded = ref(false)
let generation = 0
async function show(force = false) {
  if (loading.value) return
  const turn = ++generation
  error.value = ''
  const cached = cachedLegalDirectory()
  if (cached) { documents.value = cached.value; loaded.value = true }
  else { documents.value = []; loaded.value = false }
  if (!force && cached && Date.now() - cached.savedAt < 60 * 60_000) return
  loading.value = true
  try {
    const result = await readLegalDirectory()
    if (turn === generation) { documents.value = result; loaded.value = true }
  }
  catch (failure) {
    if (turn !== generation) return
    if (displayDenied(failure)) { documents.value = []; loaded.value = false }
    error.value = failure instanceof Error ? failure.message : '协议与政策加载失败'
  }
  finally { if (turn === generation) loading.value = false }
}
function hide() { generation++; loading.value = false }
function open(kind: string) { uni.navigateTo({ url: `/pages/user/policy?kind=${kind}` }) }
onUnmounted(hide)
defineExpose({ show, hide })
</script>
<template>
  <view v-if="layout === 'rows'" class="legal-rows" :aria-busy="loading">
    <view v-if="documents.length" class="legal-list">
      <button v-for="(document, index) in documents" :key="document.kind" class="legal-action" :class="{ 'legal-action-bordered': index < documents.length - 1 }" @tap="open(document.kind)">
        <text class="legal-title">{{ legalTitles[document.kind] }}</text><AppIcon name="next" :size="28" />
      </button>
    </view>
    <text v-if="loading && !documents.length" class="legal-hint legal-inset" role="status">正在读取协议目录…</text>
    <view v-if="error" class="legal-feedback">
      <text v-if="documents.length" class="legal-hint legal-inset" role="status">目录更新失败，当前显示上次读取的内容。</text>
      <text v-else class="legal-hint legal-inset error" role="alert">协议与政策加载失败，请稍后重试。</text>
    </view>
    <text v-else-if="loaded && !loading && !documents.length" class="legal-hint legal-inset" role="status">暂无可展示的协议与政策。</text>
    <button v-if="error || (loaded && !documents.length)" class="legal-recovery" :disabled="loading" @tap="show(true)">{{ loading ? '正在重新加载…' : '重新加载协议与政策' }}</button>
  </view>
  <template v-else-if="inline">
    <MenuItem v-for="document in documents" :key="document.kind" :title="legalTitles[document.kind]" :icon="documentIcon(document.kind)" @activate="open(document.kind)" />
    <text v-if="error" class="error">协议与政策加载失败：{{ error }}</text>
    <button v-if="error" size="mini" @tap="show(true)">重试</button>
  </template>
  <template v-else>
    <view v-if="documents.length" class="card menu">
      <MenuItem v-for="document in documents" :key="document.kind" :title="legalTitles[document.kind]" :icon="documentIcon(document.kind)" @activate="open(document.kind)" />
    </view>
    <view v-if="error" class="card"><text class="error">协议与政策加载失败：{{ error }}</text><button @tap="show(true)">重试</button></view>
  </template>
</template>
<style scoped>
.legal-rows { display: flex; flex-direction: column; gap: 12rpx; min-width: 0; }
.legal-list { min-width: 0; }
.legal-action, .legal-recovery { display: flex; align-items: center; justify-content: space-between; align-self: stretch; width: 100%; min-width: 0; min-height: 44px; box-sizing: border-box; margin: 0; padding: 20rpx 24rpx; gap: 24rpx; text-align: left; white-space: normal; overflow-wrap: anywhere; line-height: 1.6; font-size: 28rpx; }
.legal-action { border: 0; border-radius: 0; background: transparent; font-weight: 500; }
.legal-action-bordered { border-bottom: 1rpx solid #eef1f5; }
.legal-recovery { color: var(--primary); border: 1rpx solid #dbe5f4; background: #f6f9ff; }
.legal-action::after, .legal-recovery::after { border: 0; }
.legal-title { flex: 1; min-width: 0; }
.legal-hint { display: block; color: #6b7280; font-size: 24rpx; line-height: 1.8; }
.legal-inset { padding: 0 24rpx; }
.legal-hint.error { color: #b83b48; }
</style>
