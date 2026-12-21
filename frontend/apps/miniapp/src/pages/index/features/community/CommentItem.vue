<script setup lang="ts">
import EmojiText from '../../../../shared/emoji/EmojiText.vue'
import { computed, ref } from 'vue'
import { isPersonallyHidden, type Comment, type CommentListItem } from '../../../../features/community/api'
import AuthorAvatar from '../../../../features/community/AuthorAvatar.vue'
import VerificationBadges from '../../../../features/community/VerificationBadges.vue'
import AppIcon from '../../../../shared/AppIcon.vue'
import { canOpenAuthorHome, openUserHome } from '../../../../features/community/user-home-navigation'
import { formatContentTime, formatContentTimestamp } from '../../../../shared/content-date'
import { useContentClock } from '../../../../shared/use-content-clock'
const now = useContentClock()
const props = defineProps<{ item: CommentListItem; userId?: string; busy: boolean; canInteract: boolean; canDelete?: boolean; highlighted?: boolean; preferenceBusy?: boolean; likeBusy?: boolean; uncertain?: boolean }>()
const emit = defineEmits<{ reply: [item: Comment]; copy: [item: Comment]; remove: [item: Comment]; context: [id: string]; dislike: [item: Comment]; restore: [id: string]; like: [item: Comment]; report: [item: Comment] }>()
const quoteOpen = ref(false)
const available = computed(() => !isPersonallyHidden(props.item) && props.item.reply_context?.state === 'available' && props.item.reply_context.account_state !== 'cancelled')
const showLike = computed(() => !isPersonallyHidden(props.item) && props.item.audit_status === 'approved' &&
  props.item.visibility === 'visible' && !props.item.deleted && props.item.account_state !== 'cancelled')
const canReply = computed(() => showLike.value && !!props.item.author_id)
const likeCount = computed(() => !isPersonallyHidden(props.item) ? props.item.like_count : undefined)
const liked = computed(() => !isPersonallyHidden(props.item) && likeCount.value !== undefined && props.item.liked === true)
const canLike = computed(() => showLike.value && !isPersonallyHidden(props.item) &&
  props.item.can_like !== false && props.canInteract && !props.busy && !props.likeBusy)

function likeComment() {
  if (canLike.value && !isPersonallyHidden(props.item)) emit('like', props.item)
}

async function openMore() {
  const item = props.item, user = props.userId
  if (props.busy || isPersonallyHidden(item)) return
  const options = ['查看对话']
  const removal = !!user && item.author_id === user
  const canDislike = showLike.value && !removal && !props.preferenceBusy
  const deleteOption = item.parent_id ? '删除回复' : '删除评论'
  if (removal && props.canDelete) options.push(deleteOption)
  else if (canDislike) options.push('不感兴趣（仅对你屏蔽此条）')
  if (user && !removal && showLike.value && item.author_id) options.push('举报')
  try {
    const result = await uni.showActionSheet({ itemList: options })
    if (item !== props.item || user !== props.userId || props.busy || !options[result.tapIndex]) return
    const selected = options[result.tapIndex]
    if (selected === '查看对话') emit('context', item.id)
    else if (selected === '举报') emit('report', item)
    else if (selected === deleteOption && props.canDelete) emit('remove', item)
    else if (selected === '不感兴趣（仅对你屏蔽此条）' && !props.preferenceBusy) emit('dislike', item)
  } catch { /* The action sheet was dismissed. */ }
}
</script>
<template>
  <view v-if="isPersonallyHidden(item)" :id="`comment-${item.id}`" class="comment-item" :class="{ highlighted, 'comment-reply': !!item.parent_id }">
    <view class="comment-main"><view class="folded-comment"><text role="status">{{ uncertain ? '屏蔽状态待确认' : '该评论已被你屏蔽' }}</text><button class="text-action lj-button--plain" :disabled="preferenceBusy" @tap.stop="emit('restore', item.id)">{{ uncertain ? '重试核对' : preferenceBusy ? '正在取消…' : '取消屏蔽' }}</button></view></view>
  </view>
  <view v-else :id="`comment-${item.id}`" class="comment-item" :class="{ highlighted, 'comment-reply': !!item.parent_id }">
    <button class="author-home-button lj-button--plain" :disabled="!canOpenAuthorHome(item.author_id, item.account_state)" :aria-label="`进入${item.author_name || '作者'}的个人主页`" @tap.stop="openUserHome(item.author_id, item.account_state)"><AuthorAvatar :source="item.account_state === 'cancelled' ? null : item.author_avatar_url" :author="item.author_id" :version="item.account_state === 'cancelled' ? null : item.author_avatar_version" :size="item.parent_id ? 48 : 72" /></button>
    <view class="comment-main">
      <view class="comment-heading">
        <view class="comment-author">
          <button class="comment-name author-home-button lj-button--plain" :disabled="!canOpenAuthorHome(item.author_id, item.account_state)" @tap.stop="openUserHome(item.author_id, item.account_state)"><text class="comment-name-text">{{ item.author_name || '校园成员' }}</text></button>
          <VerificationBadges v-if="item.account_state !== 'cancelled'" :badges="item.verification_badges" />
        </view>
        <button class="comment-more" aria-label="更多评论操作" :disabled="busy" @tap="openMore">⋯</button>
      </view>
      <button v-if="item.parent_id && available" class="reply-target lj-button--plain" :aria-label="`回复 ${item.reply_context?.state === 'available' ? item.reply_context.author_name : ''}，查看引用`" :aria-expanded="quoteOpen" @tap="quoteOpen = !quoteOpen">
        <text class="reply-prefix" aria-hidden="true">回复</text><text class="reply-name">{{ item.reply_context?.state === 'available' ? item.reply_context.author_name : '' }}</text>
      </button>
      <text v-else-if="item.parent_id" class="comment-context-state">{{ item.reply_context?.state === 'personally_hidden' ? '回复对象已被你屏蔽' : '回复的评论已不可用' }}</text>
      <view class="comment-body" @longpress="emit('copy', item)"><EmojiText :text="item.content" :segments="item.content_segments" /></view>
      <view v-if="quoteOpen && item.reply_context?.state === 'available' && available" class="comment-quote">
        <EmojiText :text="item.reply_context.excerpt" :segments="item.reply_context.excerpt_segments" />
        <button class="text-action" :disabled="busy" @tap="emit('context', item.reply_context.id)">定位原评论</button>
      </view>
      <button v-if="item.reply_context?.state === 'personally_hidden'" class="text-action restore-reference" :disabled="preferenceBusy" @tap="emit('restore', item.reply_context.id)">取消屏蔽原评论</button>
      <text v-if="item.audit_status !== 'approved'" class="comment-context-state">{{ item.audit_status === 'pending' ? '待审核' : '未通过审核' }}</text>
      <view class="comment-actions">
        <text class="comment-date" :aria-label="`发布于${formatContentTimestamp(item.created_at)}`">{{ formatContentTime(item.created_at, new Date(now)) }}</text>
        <button class="text-action" v-if="canReply" :disabled="busy || !canInteract" @tap="emit('reply', item)">回复</button>
        <button v-if="showLike" class="text-action comment-like lj-button--plain"
          :class="{ 'comment-liked': liked }" :aria-pressed="liked" :disabled="!canLike"
          :aria-label="likeCount === undefined ? '点赞评论' : `${liked ? '取消评论点赞' : '点赞评论'}，${likeCount} 个赞`" @tap.stop="likeComment">
          <AppIcon name="like" :selected="liked" :size="36" /><text v-if="likeCount !== undefined">{{ likeCount }}</text>
        </button>
      </view>
    </view>
  </view>
</template>
<style scoped>
.folded-comment { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; color: #737780; font-size: 14px; line-height: 1.5; }
.author-home-button { display: flex; align-items: center; min-width: 44px; min-height: 44px; margin: 0; padding: 0; background: transparent; border: 0; color: inherit; font-size: inherit; text-align: left; line-height: 1.5; }
.comment-item { display: flex; align-items: flex-start; gap: 20rpx; padding: 24rpx 0 8rpx; font-size: var(--linjian-font-body); overflow-wrap: anywhere; }
.comment-item.highlighted { background: #fff8df; border-radius: 12rpx; }
.comment-main { flex: 1; min-width: 0; }
.comment-heading { display: flex; align-items: center; min-height: 44px; margin-top: -12px; gap: 8rpx; color: #737780; font-size: 24rpx; }
.comment-author { display: flex; align-items: center; gap: 8rpx; flex: 1; min-width: 0; }
.comment-name { justify-content: flex-start; min-width: 0; }
.comment-name .comment-name-text, .reply-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.reply-target { display: flex; justify-content: flex-start; align-items: center; gap: 8rpx; min-height: 44px; max-width: 100%; padding: 0; margin: 0; font-size: 24rpx; color: #737780; }
.reply-prefix { flex: none; }
.comment-heading .comment-more { display: flex; align-items: center; justify-content: center; min-width: 44px; min-height: 44px; flex-shrink: 0; margin: 0 0 0 auto; padding: 0; color: #8b8e97; font-size: 20px; border: 0; background: transparent; line-height: 1; }
.comment-body { display: block; white-space: pre-wrap; font-size: 30rpx; line-height: 1.5; color: #24252a; }
.comment-context-state { font-size: 24rpx; color: #737780; }
.comment-quote { margin-top: 8rpx; padding: 8rpx 16rpx; border-left: 3rpx solid #cbd5e1; color: #64748b; background: #f8fafc; font-size: 24rpx; }
.comment-actions { display: flex; flex-wrap: wrap; align-items: center; column-gap: 8rpx; color: #8b8e97; font-size: 24rpx; }
.comment-date { flex-shrink: 0; }
.comment-item .text-action { min-height: 44px; min-width: 44px; padding: 0 8rpx; margin: 0; display: inline-flex; align-items: center; justify-content: center; color: #737780; background: transparent; border: 0; border-radius: 0; font-size: 14px; line-height: 20px; }
.comment-item .comment-like { flex: none; gap: 4rpx; white-space: nowrap; }
.comment-item .comment-liked { color: #ad2446; }
.comment-item .author-home-button::after, .comment-item .comment-more::after, .comment-item .reply-target::after, .comment-item .text-action::after { border: 0; }
.restore-reference { text-align: left; }
</style>
