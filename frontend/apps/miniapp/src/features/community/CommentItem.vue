<script setup lang="ts">
import type { Comment } from './api'
defineProps<{ item: Comment; userId?: string; busy: boolean; canInteract: boolean; highlighted?: boolean }>()
defineEmits<{ reply: [item: Comment]; remove: [item: Comment]; context: [id: string] }>()
</script>
<template>
  <view :id="`comment-${item.id}`" class="comment-item" :class="{ highlighted }">
    <view class="comment-heading">
      <text>{{ item.author_name }}</text>
      <text v-if="item.parent_id" class="muted">{{ item.reply_context?.state === 'available' && item.reply_context.account_state !== 'cancelled' ? ` 回复 ${item.reply_context.author_name}` : item.reply_context ? ' 回复的评论已不可用' : ' 回复上下文暂不可用' }}</text>
    </view>
    <text class="comment-body">{{ item.content }}</text>
    <view v-if="item.reply_context?.state === 'available' && item.reply_context.account_state !== 'cancelled'" class="comment-quote">
      <text class="quote-text">{{ item.reply_context.author_name }}：{{ item.reply_context.excerpt }}</text>
    </view>
    <text v-if="item.audit_status !== 'approved'" class="muted">{{ item.audit_status === 'pending' ? '待审核' : '未通过审核' }}</text>
    <view class="comment-actions">
      <button class="action-button" v-if="item.audit_status === 'approved' && item.visibility === 'visible' && !item.deleted && item.author_id && item.account_state !== 'cancelled'" size="mini" :disabled="busy || !canInteract" @tap="$emit('reply', item)">回复</button>
      <button class="action-button" v-if="item.parent_id" size="mini" :disabled="busy" @tap="$emit('context', item.id)">查看对话</button>
      <button class="action-button" v-if="item.author_id === userId" size="mini" :disabled="busy || !canInteract" @tap="$emit('remove', item)">删除</button>
    </view>
  </view>
</template>
<style scoped>
.comment-item { padding: 20rpx 0; font-size: var(--linjian-font-body); overflow-wrap: anywhere; }
.comment-item.highlighted { background: #fff8df; border-radius: 12rpx; padding-left: 12rpx; padding-right: 12rpx; }
.comment-heading { display: flex; flex-wrap: wrap; }
.comment-body { display: block; margin: 8rpx 0; white-space: pre-wrap; }
.comment-quote { margin: 12rpx 0; padding: 8rpx 16rpx; border-left: 4rpx solid #cbd5e1; color: #64748b; background: #f8fafc; }
.comment-quote .quote-text { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.comment-actions { display: flex; flex-wrap: wrap; gap: 8rpx; }
.comment-actions .action-button { margin: 0; min-height: 44px; min-width: 44px; display: inline-flex; align-items: center; justify-content: center; line-height: 1.4; }
</style>
