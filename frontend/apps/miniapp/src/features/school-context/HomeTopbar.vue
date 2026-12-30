<script setup lang="ts">
import AppIcon from '../../shared/AppIcon.vue'
import type { SchoolDisplay } from './api'
import type { homeTopbarLayout } from '../../shared/home-topbar-layout'
import BrandImage from './BrandImage.vue'
defineProps<{
  school?: Pick<SchoolDisplay, 'name' | 'short_name'>
  logo?: { school: string; revision: number }
  layout: ReturnType<typeof homeTopbarLayout>
}>()
const emit = defineEmits<{ search: [] }>()
</script>
<template>
  <view class="home-topbar" :style="{ paddingTop: `${layout.statusBarHeight}px` }">
    <view class="home-topbar-row" :style="{ height: `${layout.rowHeight}px`, paddingRight: `${layout.rightInset}px` }">
      <BrandImage v-if="logo" :key="logo.school" class="home-topbar-logo" :school="logo.school" purpose="logo" :revision="logo.revision" enabled compact aria-hidden="true" />
      <text class="home-topbar-title">{{ school?.short_name || school?.name || '校园社区' }}</text>
      <button class="home-topbar-search" aria-label="搜索帖子" hover-class="home-topbar-search-pressed" @tap.stop="emit('search')">
        <view class="home-topbar-icon"><AppIcon name="search" :size="44" /></view>
      </button>
    </view>
  </view>
</template>
<style scoped>
.home-topbar { position: fixed; top: 0; left: 0; right: 0; z-index: 20; background: #fff; color: #182235; }
.home-topbar-row { display: flex; align-items: center; gap: 8rpx; padding-left: 12px; box-sizing: border-box; }
.home-topbar-logo { max-width: 32px; max-height: 32px; }
.home-topbar-title { flex: 0 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 32rpx; font-weight: 700; line-height: 1.4; }
.home-topbar-search { display: flex; align-items: center; justify-content: center; flex: 0 0 44px; width: 44px; height: 44px; min-width: 44px; min-height: 44px; margin: 0; padding: 0; border: 0; border-radius: 12rpx; background: transparent; line-height: 1; }
.home-topbar-search::after { border: 0; }
.home-topbar-search-pressed { opacity: .65; background: #f1f5f9; }
.home-topbar-icon { display: flex; align-items: center; justify-content: center; padding-left: 8rpx; }
</style>
