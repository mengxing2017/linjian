<script setup lang="ts">
import AppIcon from '../../../../shared/AppIcon.vue'
import { formatPostCount } from '../../sharing'

defineProps<{
  likeCount: number; commentCount: number; liked?: boolean; busy?: boolean; canLike?: boolean;
  canShare?: boolean; postId?: string; school?: string; mode?: 'compact' | 'detail'
}>()
const emit = defineEmits<{ like: []; comment: [] }>()
const count = (value: number) => value > 0 ? ` ${formatPostCount(value)}` : ''
</script>
<template>
  <view v-if="mode === 'compact'" class="post-counts-compact">
    <view class="post-counts-compact-item"><AppIcon name="like" :size="22" /><text>赞{{ count(likeCount) }}</text></view>
    <view class="post-counts-compact-item"><AppIcon name="comment" :size="22" /><text>评论{{ count(commentCount) }}</text></view>
  </view>
  <view v-else-if="mode === 'detail'" class="detail-counts">
    <button class="detail-count lj-button--plain" :class="{ liked, 'is-disabled': !canLike || busy }" :disabled="!canLike || busy" :loading="busy" :aria-pressed="!!liked" :aria-label="`${liked ? '取消点赞' : '点赞'}${likeCount > 0 ? `，${likeCount} 个赞` : ''}`" @tap.stop="emit('like')"><AppIcon name="like" :selected="liked" :size="40" /><text class="detail-count-label">{{ likeCount > 0 ? formatPostCount(likeCount) : '赞' }}</text></button>
    <button class="detail-count lj-button--plain" :aria-label="commentCount > 0 ? `查看 ${commentCount} 条评论` : '查看评论'" @tap.stop="emit('comment')"><AppIcon name="comment" :size="40" /><text class="detail-count-label">{{ formatPostCount(commentCount) }}</text></button>
    <button v-if="canShare" class="detail-count lj-button--plain" open-type="share" :data-post-id="postId" :data-school="school" aria-label="分享" @tap.stop><AppIcon name="share" :size="40" /><text class="detail-count-label">分享</text></button>
    <button v-else class="detail-count lj-button--plain is-disabled" disabled aria-label="暂不可分享" @tap.stop><AppIcon name="share" :size="40" /><text class="detail-count-label">分享</text></button>
  </view>
  <view v-else class="feed-counts">
    <button class="count-button lj-button--plain" :class="{ liked }" :disabled="!canLike || busy" :loading="busy" :aria-pressed="!!liked" :aria-label="`${liked ? '取消点赞' : '点赞'}${likeCount > 0 ? `，${likeCount} 个赞` : ''}`" @tap.stop="emit('like')"><AppIcon name="like" :selected="liked" :size="30" /><text>{{ liked ? '已赞' : '赞' }}{{ count(likeCount) }}</text></button>
    <button class="count-button lj-button--plain" :aria-label="commentCount > 0 ? `查看 ${commentCount} 条评论` : '查看评论'" @tap.stop="emit('comment')"><AppIcon name="comment" :size="30" /><text>评论{{ count(commentCount) }}</text></button>
    <button class="count-button lj-button--plain" v-if="canShare" open-type="share" :data-post-id="postId" :data-school="school" @tap.stop><AppIcon name="share" :size="30" /><text>分享</text></button>
    <button class="count-button lj-button--plain" v-else disabled @tap.stop>暂不可分享</button>
  </view>
</template>
<style scoped>
.feed-counts { display: flex; flex-wrap: wrap; gap: 4rpx; margin-top: 12rpx; border-top: 1px solid #ecebf0; color: #616776; }
.detail-counts { display: flex; flex: none; align-items: center; gap: 2px; color: #697a73; }
.detail-counts .detail-count { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; width: 44px; min-width: 44px; height: 44px; min-height: 44px; padding: 0; margin: 0; border: 0; background: transparent; color: inherit; font-size: 10px; line-height: 12px; font-variant-numeric: tabular-nums; }
.detail-counts .detail-count-label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.detail-counts .detail-count.liked { color: var(--primary); }
.detail-counts .detail-count.is-disabled { opacity: .42; }
.detail-counts .detail-count::after { border: 0; }
.feed-counts .count-button { flex: 1 0 auto; display: flex; align-items: center; justify-content: center; gap: 6rpx; min-width: 44px; min-height: 44px; padding: 0 4rpx; margin: 0; font-size: var(--linjian-font-caption); border: 0; color: inherit; background: transparent; line-height: 1.4; white-space: nowrap; font-variant-numeric: tabular-nums; }
.feed-counts .count-button::after { border: 0; }
.feed-counts .count-button.liked { color: var(--primary); font-weight: 700; }
.post-counts-compact, .post-counts-compact-item { display: flex; align-items: center; gap: 4rpx; }
.post-counts-compact { flex-shrink: 0; gap: 10rpx; color: #616776; font-size: var(--linjian-font-caption); white-space: nowrap; }
</style>
