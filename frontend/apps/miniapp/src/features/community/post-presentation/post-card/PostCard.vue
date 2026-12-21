<script setup lang="ts">
import AuthorAvatar from '../../AuthorAvatar.vue'
import VerificationBadges from '../../VerificationBadges.vue'
import EmojiText from '../../../../shared/emoji/EmojiText.vue'
import { computed, inject, type ComputedRef } from 'vue'
import { formatContentTime, formatContentTimestamp } from '../../../../shared/content-date'
import { useContentClock } from '../../../../shared/use-content-clock'
import { isPersonallyHidden, type HotPostSummary, type PostListItem as CommunityPost } from '../../api'
import { postFeedCopy, postFeedStatus, postFeedTags, placeholderFeedPost } from '../../post-feed-card'
import { canOpenAuthorHome, isCancelledAuthor } from '../../user-home-navigation'
import AppIcon from '../../../../shared/AppIcon.vue'
import PostGallery from '../../../media/PostGallery.vue'
import PostActions from '../post-actions/PostActions.vue'
const props = withDefaults(defineProps<{ post?: CommunityPost; feedId?: string; compact?: HotPostSummary; school?: string; userId?: string; mine?: boolean; busy?: boolean; error?: string; uncertain?: boolean; showTags?: boolean }>(), { post: () => placeholderFeedPost(), school: '' })
const feed = inject<ComputedRef<Map<string, CommunityPost>>>('linjian:feed-posts')
const post = computed(() => (props.feedId && feed?.value.get(props.feedId)) || props.post)
const now = useContentClock()
const emit = defineEmits<{ open: [post: CommunityPost]; 'open-compact': [post: HotPostSummary]; like: [post: CommunityPost]; comment: [post: CommunityPost]; retry: [post: CommunityPost]; more: [post: CommunityPost]; restore: [post: CommunityPost]; 'open-author': [author: string] | [author: null, state: 'cancelled'] }>()
const rankIcon = (rank: number) => rank === 1 ? 'hot-first' : rank === 2 ? 'hot-second' : rank === 3 ? 'hot-third' : 'following'
const cancelledAuthor = computed(() => !isPersonallyHidden(post.value) && isCancelledAuthor(post.value.author_id, post.value.account_state))
function openAuthor() {
  const value = post.value
  if (isPersonallyHidden(value)) return
  if (cancelledAuthor.value) emit('open-author', null, 'cancelled')
  else if (value.author_id && canOpenAuthorHome(value.author_id, value.account_state)) emit('open-author', value.author_id)
}
const status = computed(() => !isPersonallyHidden(post.value) && props.mine && props.userId && post.value.author_id === props.userId ? postFeedStatus(post.value) : '')
const copy = computed(() => isPersonallyHidden(post.value) ? { title: '', summary: '' } : postFeedCopy(post.value))
const tags = computed(() => postFeedTags(props.showTags && !isPersonallyHidden(post.value) ? post.value.tags : []))
const publishedDate = computed(() => isPersonallyHidden(post.value) ? '' : formatContentTime(post.value.display_published_at, new Date(now.value)))
</script>
<template>
  <view v-if="compact" class="feed-card compact-card" role="button" :aria-label="`第${compact.rank}名 ${compact.display_label}`" @tap="emit('open-compact', compact)">
    <AppIcon :name="rankIcon(compact.rank)" :size="32" />
    <text class="compact-rank">{{ compact.rank }}</text>
    <view class="compact-title"><EmojiText :text="compact.display_label" :segments="compact.display_label_segments" /></view>
    <PostActions mode="compact" :like-count="compact.like_count" :comment-count="compact.comment_count" />
  </view>
  <view v-else-if="!isPersonallyHidden(post)" class="feed-card" role="link" aria-label="查看帖子详情" @tap="emit('open', post)">
    <view class="feed-meta">
      <button class="author-avatar-button lj-button--plain" :disabled="!canOpenAuthorHome(post.author_id, post.account_state)" :aria-label="`进入${post.author_name || '作者'}的个人主页`" @tap.stop="openAuthor"><AuthorAvatar :source="cancelledAuthor ? null : post.author_avatar_url" :author="post.author_id" :version="cancelledAuthor ? null : post.author_avatar_version" /></button>
      <button class="feed-byline author-name-button lj-button--plain" :disabled="!canOpenAuthorHome(post.author_id, post.account_state)" @tap.stop="openAuthor">
        <view class="feed-author-row">
          <text class="feed-author">{{ post.author_name || '校园成员' }}</text>
          <VerificationBadges v-if="!cancelledAuthor" :badges="post.verification_badges" />
        </view>
        <text class="feed-time" :aria-label="`发布于${formatContentTimestamp(post.display_published_at)}`">{{ publishedDate }}</text>
      </button>
      <slot name="more"><button v-if="post.can_interact || (!mine && post.author_id && post.author_id !== userId)" class="feed-more lj-button--plain" aria-label="更多操作" :disabled="busy" @tap.stop="emit('more', post)">⋯</button></slot>
    </view>
    <view class="feed-content">
      <view class="feed-copy">
        <view v-if="post.is_top" class="post-pin-label" aria-label="学校置顶"><view class="post-pin-icon" aria-hidden="true" /><text>置顶</text></view>
        <view v-if="copy.title" class="feed-title"><EmojiText :text="copy.title" :segments="post.title_segments" /></view>
        <view class="feed-summary"><EmojiText :text="copy.summary" :segments="post.preview_segments ?? post.content_segments" /></view>
      </view>
    </view>
    <PostGallery :school="school" :sources="post.images" :items="post.image_items" feed />
    <view v-if="tags.visible.length" class="feed-tags" aria-label="帖子所属标签">
      <text v-for="tag in tags.visible" :key="tag" class="feed-tag" :aria-label="tag">#{{ tag }}</text>
      <text v-if="tags.remaining" class="feed-tag feed-tag-extra" :aria-label="`另有 ${tags.remaining} 个标签，详情页查看全部`">+{{ tags.remaining }}</text>
    </view>
    <PostActions :like-count="post.like_count" :comment-count="post.comment_count" :liked="post.liked === true" :busy="busy" :can-like="post.can_interact === true" :can-share="post.can_share === true && !error" :post-id="post.id" :school="school" @like="emit('like', post)" @comment="emit('comment', post)" />
    <view v-if="error" class="feed-error" @tap.stop><text role="alert">{{ error }}</text><button :disabled="busy" @tap.stop="emit('retry', post)">重试核对</button></view>
    <text v-if="status" class="feed-status">{{ status }}</text>
  </view>
</template>
<style scoped>
.author-avatar-button { flex-shrink: 0; min-width: 44px; min-height: 44px; padding: 0; margin: 0; background: transparent; border: 0; display: flex; align-items: center; justify-content: center; }
.author-name-button { display: flex; flex-direction: column; justify-content: center; align-items: stretch; gap: 0; min-height: 44px; padding: 0; margin: 0; background: transparent; border: 0; text-align: left; }
.author-avatar-button::after, .author-name-button::after { border: 0; }
.feed-card {
  width: 100%;
  box-sizing: border-box;
  padding: var(--linjian-space-card) var(--linjian-space-card) 6rpx;
  background: #fff;
  border: 1px solid #ecebf0;
  border-radius: var(--linjian-radius-card);
}
.feed-more { display: flex; align-items: center; justify-content: center; flex: 0 0 44px; min-height: 44px; width: 44px; padding: 0; margin: 0; background: transparent; border: 0; color: #6b7280; font-size: 20px; line-height: 1; }
.feed-more::after { border: 0; }
.feed-meta {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin-bottom: 8rpx;
  color: #6b7280;
  font-size: var(--linjian-font-meta);
  line-height: 1.4;
}
.feed-byline { flex: 1; min-width: 0; }
.feed-author-row { display: flex; align-items: center; gap: 8rpx; min-width: 0; line-height: 1.5; }
.feed-author {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #202435;
  font-weight: 700;
}
.feed-time {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #6b7280;
  font-size: var(--linjian-font-caption);
}
.feed-content {
  display: flex;
  align-items: flex-start;
  gap: 16rpx;
}
.feed-copy {
  flex: 1;
  min-width: 0;
}
.feed-title,
.feed-summary {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.feed-title {
  -webkit-line-clamp: 2;
  margin-bottom: 8rpx;
  font-size: var(--linjian-font-title);
  line-height: 1.4;
  font-weight: 600;
}
.feed-summary {
  -webkit-line-clamp: 3;
  font-size: var(--linjian-font-body);
  line-height: var(--linjian-line-body);
  color: #4b5263;
}
.compact-card { display: flex; align-items: center; gap: 10rpx; height: 44px; padding: 0; border: 0; }
.compact-rank { flex: 0 0 32rpx; font-weight: 700; text-align: center; }
.compact-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.feed-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.feed-tag { min-width: 0; max-width: min(128px, 100%); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 3px 8px; border-radius: 5px; color: var(--primary); background: #edf3ff; font-size: 12px; line-height: 20px; }
.feed-tag-extra { flex-shrink: 0; color: #6b7280; background: #f3f4f6; }
.feed-error { color: #b91c1c; font-size: var(--linjian-font-caption); }
.feed-status {
  display: block;
  margin-top: 8rpx;
  font-size: var(--linjian-font-meta);
  color: #6b7280;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
</style>
