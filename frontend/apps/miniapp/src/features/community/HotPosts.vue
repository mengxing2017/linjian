<script setup lang="ts">
import { onUnmounted, watch } from 'vue'
import { communityApi } from './api'
import { createHotPosts } from './use-hot-posts'
import { onPostInvalidated } from './post-invalidations'
import { schoolContext, scopeKey } from '../school-context/context'
import { session } from '../identity/session'
import { handlePageError, navigate } from '../../shared/use-page'
import PostCard from './post-presentation/post-card/PostCard.vue'

const props = defineProps<{ active: boolean; eligible: boolean }>()
const board = createHotPosts({
  scope: () => session.user && schoolContext.id
    ? { key: `${scopeKey()}:${session.user.id}`, school: schoolContext.id }
    : undefined,
  read: communityApi.hotRanking,
  failure: handlePageError,
  navigate: (school, post) => navigate(`/pages/index/detail?school=${school}&id=${post}`),
  reducedMotion: typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches,
})
const { items, pages, page, rowsPerPage, touching, autoplay, enabledPeriods, period, closed, loading, failed, visible, selected, meta } = board
const labels = { week: '周榜', month: '月榜' }
const stopInvalidations = onPostInvalidated(board.invalidate)
watch(() => [scopeKey(), session.user?.id] as const, () => {
  board.hide()
  if (props.active) void board.show(true)
}, { flush: 'sync' })
watch(() => props.active, (active, previous) => {
  if (active) void board.show(!previous)
  else board.pause()
}, { immediate: true, flush: 'sync' })
onUnmounted(() => { stopInvalidations(); board.dispose() })
defineExpose({
  show: () => props.active ? board.show(true) : Promise.resolve(),
  hide: board.pause,
  refresh: () => props.active ? (board.visible.value ? board.refresh() : board.show(true)) : Promise.resolve(),
})
</script>
<template>
  <view v-if="eligible && (visible || meta) && !closed" class="hot-posts">
    <view class="hot-posts-header">
      <text class="hot-posts-label">本校热榜</text>
      <button v-for="option in enabledPeriods.length > 1 ? enabledPeriods : []" :key="option"
        class="header-button lj-button--multiline" :class="{ 'header-button--selected': option === (selected === 'default' ? period : selected) }" size="mini" :disabled="!active" :aria-pressed="option === (selected === 'default' ? period : selected)" @tap="board.select(option)">{{ labels[option] }}</button>
      <text v-if="enabledPeriods.length === 1">{{ labels[enabledPeriods[0]] }}</text>
      <button class="header-button lj-button--multiline" v-if="items.length > 1" size="mini" :disabled="!active" :aria-expanded="rowsPerPage === 3" @tap="board.setRowsPerPage(rowsPerPage === 1 ? 3 : 1)">{{ rowsPerPage === 1 ? '展开' : '收起' }}</button>
    </view>
    <view v-if="!items.length" class="hot-posts-state">
      <text v-if="loading">正在加载</text>
      <button v-else-if="failed" class="header-button lj-button--multiline" size="mini" @tap="board.refresh()">热榜加载失败，点击重试</button>
      <text v-else>本周期暂无上榜帖子</text>
    </view>
    <swiper v-else
      class="hot-posts-swiper"
      :style="{ height: `${Math.min(items.length, rowsPerPage) * 44}px` }"
      vertical
      :circular="pages.length > 1"
      :autoplay="autoplay"
      :interval="4000"
      :current="page"
      @change="board.changePage($event.detail.current)"
      @touchstart="touching = true"
      @touchend="touching = false"
      @touchcancel="touching = false"
    >
      <swiper-item v-for="(group, index) in pages" :key="index">
        <PostCard v-for="item in group" :key="item.id" :compact="item" @open-compact="board.open" />
      </swiper-item>
    </swiper>
  </view>
</template>
<style scoped>
.hot-posts { padding: 0 16rpx; margin: 8rpx 0; background: #fff; border-radius: var(--linjian-radius-card); }
.hot-posts-header { display: flex; align-items: center; gap: 8rpx; }
.hot-posts-label { flex: 1; min-width: 0; font-size: var(--linjian-font-body); font-weight: 600; }
.hot-posts-state { padding: 12rpx 0 20rpx; }
.hot-posts-header .header-button--selected { font-weight: 700; }
.hot-posts-header .header-button { flex-shrink: 0; min-height: 44px; min-width: 44px; margin: 0; padding: 0 12rpx; line-height: 1.4; display: flex; align-items: center; justify-content: center; border: 0; font-size: 14px; line-height: 20px; background: transparent; }
.hot-posts-header .header-button::after { border: 0; }
</style>
