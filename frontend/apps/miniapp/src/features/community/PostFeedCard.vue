<script setup lang="ts">
import AuthorAvatar from './AuthorAvatar.vue'
import EmojiText from '../../shared/emoji/EmojiText.vue'
import { computed } from 'vue'
import { formatContentDate, formatContentDateTime } from '../../shared/content-date'
import { isPersonallyHidden, type PostListItem as CommunityPost } from './api'
import { postFeedCopy, postFeedStatus, postFeedTags, placeholderFeedPost } from './post-feed-card'
import AppIcon from '../../shared/AppIcon.vue'
import PostGallery from '../media/PostGallery.vue'
import { formatPostCount } from './sharing'
const props = withDefaults(defineProps<{ post?: CommunityPost; school: string; userId?: string; mine?: boolean; busy?: boolean; error?: string; uncertain?: boolean; calendarYear?: number; showTime?: boolean; showTags?: boolean }>(), { post: () => placeholderFeedPost() })
const emit = defineEmits<{ open: [post: CommunityPost]; like: [post: CommunityPost]; comment: [post: CommunityPost]; retry: [post: CommunityPost]; dislike: [post: CommunityPost]; restore: [post: CommunityPost]; 'open-author': [author: string] }>()
function openAuthor() { if (props.post.author_id) emit('open-author', props.post.author_id) }
const status = computed(() => !isPersonallyHidden(props.post) && props.mine && props.userId && props.post.author_id === props.userId ? postFeedStatus(props.post) : '')
const copy = computed(() => isPersonallyHidden(props.post) ? { title: '', summary: '' } : postFeedCopy(props.post))
const tags = computed(() => postFeedTags(props.showTags && !isPersonallyHidden(props.post) ? props.post.tags : []))
const publishedDate = computed(() => isPersonallyHidden(props.post) ? '' : (props.showTime ? formatContentDateTime : formatContentDate)(props.post.display_published_at, props.calendarYear === undefined ? undefined : new Date(Date.UTC(props.calendarYear, 0, 1))))
async function openMore() {
  const item = props.post, school = props.school, user = props.userId
  try {
    const choice = await uni.showActionSheet({ itemList: ['不感兴趣（屏蔽这条帖子，仅对你生效）'] })
    if (choice.tapIndex === 0 && item === props.post && school === props.school && user === props.userId) emit('dislike', item)
  } catch { /* The action sheet was dismissed. */ }
}
</script>
<template>
  <view v-if="isPersonallyHidden(post)" class="feed-card folded-card">
    <view class="feed-meta">
      <button class="author-avatar-button lj-button--plain" :disabled="!post.author_id" :aria-label="`进入${post.author_name || '作者'}的个人主页`" @tap.stop="openAuthor"><AuthorAvatar :source="post.author_avatar_url" :author="post.author_id" :version="post.author_avatar_version" /></button>
      <button class="feed-author author-name-button lj-button--plain" :disabled="!post.author_id" @tap.stop="openAuthor">{{ post.author_name || '校园成员' }}</button>
    </view>
    <view class="folded-row"><text role="status">{{ uncertain ? '屏蔽状态待确认' : '该帖子已被你屏蔽' }}</text><button v-if="!uncertain" class="folded-restore lj-button--plain" :disabled="busy" @tap.stop="emit('restore', post)">{{ busy ? '正在取消…' : '取消屏蔽' }}</button></view>
    <view v-if="error" class="feed-error"><text role="alert">{{ error }}</text><button :disabled="busy" @tap.stop="emit('retry', post)">重试核对</button></view>
  </view>
  <view v-else class="feed-card" role="link" aria-label="查看帖子详情" @tap="emit('open', post)">
    <view class="feed-meta">
      <button class="author-avatar-button lj-button--plain" :disabled="!post.author_id" :aria-label="`进入${post.author_name || '作者'}的个人主页`" @tap.stop="openAuthor"><AuthorAvatar :source="post.author_avatar_url" :author="post.author_id" :version="post.author_avatar_version" /></button>
      <button class="feed-author author-name-button lj-button--plain" :disabled="!post.author_id" @tap.stop="openAuthor">{{ post.author_name || '校园成员' }}</button>
      <text class="feed-time">{{ publishedDate }}</text>
      <button v-if="!mine && post.author_id !== userId" class="feed-more lj-button--plain" aria-label="更多操作" :disabled="busy" @tap.stop="openMore">⋯</button>
    </view>
    <view class="feed-content">
      <view class="feed-copy">
        <view v-if="post.is_top" class="post-pin-label" aria-label="学校置顶"><view class="post-pin-icon" aria-hidden="true" /><text>置顶</text></view>
        <view v-if="copy.title" class="feed-title"><EmojiText :text="copy.title" :segments="post.title_segments" /></view>
        <view class="feed-summary"><EmojiText :text="copy.summary" :segments="post.preview_segments ?? post.content_segments" /></view>
      </view>
    </view>
    <PostGallery :school="school" :sources="post.images" feed />
    <view v-if="tags.visible.length" class="feed-tags" aria-label="帖子所属标签">
      <text v-for="tag in tags.visible" :key="tag" class="feed-tag" :aria-label="tag">#{{ tag }}</text>
      <text v-if="tags.remaining" class="feed-tag feed-tag-extra" :aria-label="`另有 ${tags.remaining} 个标签，详情页查看全部`">+{{ tags.remaining }}</text>
    </view>
    <view class="feed-counts">
      <button class="count-button lj-button--plain" :disabled="busy || post.can_interact !== true" :loading="busy" :aria-label="`${post.liked === true ? '取消点赞' : '点赞'}，${post.like_count} 个赞`" :class="{ liked: post.liked === true }" @tap.stop="emit('like', post)"><AppIcon name="like" :selected="post.liked === true" :size="26" />{{ post.liked === true ? '已赞' : '赞' }}{{ post.like_count ? ` ${formatPostCount(post.like_count)}` : '' }}</button>
      <button class="count-button lj-button--plain" :aria-label="`查看 ${post.comment_count} 条评论`" @tap.stop="emit('comment', post)"><AppIcon name="comment" :size="26" />评论{{ post.comment_count ? ` ${formatPostCount(post.comment_count)}` : '' }}</button>
      <button class="count-button lj-button--plain" v-if="post.can_share === true && !error" open-type="share" :data-post-id="post.id" :data-school="school" @tap.stop>分享</button>
      <button class="count-button lj-button--plain" v-else disabled @tap.stop>暂不可分享</button>
    </view>
    <view v-if="error" class="feed-error" @tap.stop><text role="alert">{{ error }}</text><button :disabled="busy" @tap.stop="emit('retry', post)">重试核对</button></view>
    <text v-if="status" class="feed-status">{{ status }}</text>
  </view>
</template>
<style scoped>
.folded-row { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; margin-left: 92rpx; color: #737780; font-size: 14px; line-height: 1.5; }
.folded-restore { min-width: 44px; min-height: 44px; margin: 0; padding: 0 4rpx; color: #647469; background: transparent; font-size: 14px; }
.folded-restore::after { border: 0; }
.author-avatar-button { min-width: 44px; min-height: 44px; padding: 0; margin: 0; background: transparent; border: 0; display: flex; align-items: center; justify-content: center; }
.author-name-button { min-height: 44px; padding: 0; margin: 0; background: transparent; border: 0; text-align: left; line-height: 1.5; }
.author-avatar-button::after, .author-name-button::after { border: 0; }
.feed-card {
  width: 100%;
  box-sizing: border-box;
  padding: var(--linjian-space-card);
  background: #fff;
  border-radius: var(--linjian-radius-card);
}
.feed-more { display: flex; align-items: center; justify-content: center; min-height: 44px; width: 44px; padding: 0; margin: -8rpx 0; background: transparent; border: 0; color: #6b7280; font-size: 20px; line-height: 1; }
.feed-more::after { border: 0; }
.feed-meta {
  display: flex;
  align-items: center;
  gap: 20rpx;
  margin-bottom: 8rpx;
  color: #6b7280;
  font-size: var(--linjian-font-meta);
  line-height: 1.4;
}
.feed-author {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.feed-time {
  flex-shrink: 0;
  white-space: nowrap;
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
}
.feed-media {
  flex: 0 0 152rpx;
  width: 152rpx;
}
.feed-counts {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8rpx;
  margin-top: 8rpx;
  color: #6b7280;
  font-size: var(--linjian-font-caption);
  line-height: 1.4;
}
.feed-tags { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.feed-tag { min-width: 0; max-width: min(128px, 100%); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 3px 8px; border-radius: 5px; color: var(--primary); background: #edf3ff; font-size: 12px; line-height: 20px; }
.feed-tag-extra { flex-shrink: 0; color: #6b7280; background: #f3f4f6; }
.feed-counts .count-button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6rpx; min-width: 44px; min-height: 44px; padding: 0; margin: 0; font-size: 14px; border: 0; color: inherit; background: transparent; line-height: 1.4; }
.feed-counts .count-button::after { border: 0; }
.feed-counts .count-button.liked { color: #dc2626; }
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
