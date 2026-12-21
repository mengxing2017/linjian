<script setup lang="ts">
import { computed, onUnmounted, ref, watch, nextTick } from 'vue'
import { communityApi, isPersonallyHidden, type PostListItem as CommunityPost, type UserProfileComment } from '../../../../features/community/api'
import { session } from '../../../../features/identity/session'
import { schoolContext, scopeKey, requireSchool, onScopeChange } from '../../../../features/school-context/context'
import { navigate, confirm, handlePageError } from '../../../../shared/use-page'
import { createUserHome, type UserHomeTab } from './use-user-home'
import { createPostListActions } from '../../../../features/community/use-post-list-actions'
import { setUserFollow } from './user-follow'
import { invalidateFollow, invalidatePost } from '../../../../features/community/post-invalidations'
import { confirmDeletion, deleteLabel, deletionFailure, type DeletionKind } from './content-deletion'
import { useRowSwipe } from './use-row-swipe'
import { cancelledHomePath, openUserHome } from '../../../../features/community/user-home-navigation'
import { useCancelledHomeScope } from './use-cancelled-home-scope'
import { formatContentTime, formatContentTimestamp } from '../../../../shared/content-date'
import { provideContentClock } from '../../../../shared/use-content-clock'
const contentClock = provideContentClock()
const now = contentClock.now
import CommunityUserAvatar from '../../../../features/community/CommunityUserAvatar.vue'
import VerificationBadges from '../../../../features/community/VerificationBadges.vue'
import PostCard from '../../../../features/community/post-presentation/post-card/PostCard.vue'
import PageStatus from '../../../../shared/PageStatus.vue'
import PageWindow from '../../../../shared/PageWindow.vue'
import SelectionTabs from '../shared/SelectionTabs.vue'
import EmojiText from '../../../../shared/emoji/EmojiText.vue'
import PhoneBindingPanel from '../../../../features/miniapp-users/PhoneBindingPanel.vue'
import HomeDeletionRow from './HomeDeletionRow.vue'

const props = defineProps<{ user: string; school: string; initial?: string; cancelled?: boolean }>()
const cancelledHome = useCancelledHomeScope(() => props.school)
const cancelledVisible = computed(() => props.cancelled && cancelledHome.available.value)
const scope = () => `${scopeKey()}:${session.user?.id ?? ''}`
const home = createUserHome({ api: communityApi, scope, school: () => schoolContext.id, routeSchool: () => props.school, user: () => props.user, prepare: requireSchool, failure: handlePageError })
if (['posts', 'comments', 'likes'].includes(props.initial ?? '')) home.tab.value = props.initial as UserHomeTab
const { profile, tab, lists, loading, error, unavailable } = home
const currentList = computed(() => lists[tab.value])
const activePosts = computed({ get: () => currentList.value.posts, set: value => { currentList.value.posts = value } })
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()
const actions = createPostListActions({ api: communityApi, posts: activePosts, scope, school: () => schoolContext.id, visible: home.isVisible, beforePublicAction: () => phone.value?.ensure() ?? Promise.resolve(false), failure: handlePageError, readable: post => !isPersonallyHidden(post) && (profile.value?.viewer.is_self && tab.value === 'posts' ? post.visibility !== 'deleted' : post.audience === 'public' && post.audit_status === 'approved' && post.visibility === 'visible') })
const relationshipBusy = ref(false), preferenceBusy = ref(false), operationError = ref('')
const swipe = useRowSwipe(), expandedDeletion = swipe.expanded
const deleting = ref<symbol>()
type HomeItem = CommunityPost | UserProfileComment
function canDelete(item: HomeItem) {
  return tab.value !== 'likes' && !isPersonallyHidden(item) && profile.value?.viewer.is_self === true &&
    !!session.user?.id && item.author_id === session.user.id && item.school_id === schoolContext.id &&
    typeof item.revision === 'number' && Number.isSafeInteger(item.revision) && item.revision > 0
}
function deletionKind(item: HomeItem): DeletionKind {
  return 'post_id' in item && typeof item.post_id === 'string' ? (item.parent_id ? 'reply' : 'comment') : 'post'
}
function postMenu(post: CommunityPost) {
  if (deleting.value) return
  if (!isPersonallyHidden(post) && post.can_interact) void actions.more(post, session.user?.id, row => { void removeItem(row) })
  else void removeItem(post, true)
}
async function removeItem(item: HomeItem, menu = false) {
  if (deleting.value || !canDelete(item) || isPersonallyHidden(item) || item.revision === undefined) return
  const current = home.capture(), kind = deletionKind(item), list = kind === 'post' ? 'posts' : 'comments'
  const school = schoolContext.id, activeScope = scope(), postId = typeof item.post_id === 'string' ? item.post_id : item.id
  const target = { id: item.id, revision: item.revision }
  const latest = () => (list === 'posts' ? lists.posts.posts : lists.comments.comments).find(row => row.id === target.id)
  const valid = () => {
    const row = latest()
    return current() && tab.value === list && !!row && canDelete(row) && !isPersonallyHidden(row) && row.revision === target.revision
  }
  const turn = Symbol()
  deleting.value = turn
  swipe.reset()
  operationError.value = ''
  try {
    if (menu) {
      const selected = await uni.showActionSheet({ itemList: [deleteLabel(kind)], itemColor: '#b91c1c' }).catch(() => undefined)
      if (selected?.tapIndex !== 0 || !valid()) return
    }
    if (!await confirmDeletion(kind) || !current() || tab.value !== list) return
    if (!valid()) {
      operationError.value = '内容已更新，请核对后重新确认删除。'
      await home.reconcileDeletion(list)
      return
    }
    try {
      await (kind === 'post' ? communityApi.remove(school, target) : communityApi.deleteComment(school, target))
    } catch (cause) {
      if (!current()) return
      const { conflict, uncertain } = deletionFailure(cause)
      operationError.value = uncertain ? '删除结果待确认，正在核对。' : handlePageError(cause)
      if (conflict || uncertain) {
        await home.reconcileDeletion(list)
        if (!current()) return
        if (uncertain) {
          try {
            if (kind === 'post') await communityApi.post(school, postId)
            else await communityApi.commentContext(school, postId, target.id)
            if (current()) operationError.value = '内容仍可访问，请核对后重新确认删除。'
          } catch (readCause) {
            if (!current()) return
            operationError.value = readCause && typeof readCause === 'object' && 'status' in readCause && readCause.status === 404
              ? '目标已不可用，请刷新核对。' : '删除结果待确认，请刷新核对。'
          }
        }
      }
      return
    }
    invalidatePost(activeScope, school, postId, true)
    if (!current()) return
    home.removeDeleted(list, target.id)
    const synced = await home.reconcileDeletion(list)
    if (!synced && current()) operationError.value = '删除已完成，下拉刷新可同步列表与统计。'
  } finally { if (deleting.value === turn) deleting.value = undefined }
}
const tabs = [{ id: 'posts', label: '动态' }, { id: 'comments', label: '评论' }, { id: 'likes', label: '赞同' }] as const
const metrics = computed(() => {
  const stats = props.cancelled ? undefined : profile.value?.stats
  return [
    { key: 'posts', label: '动态', value: stats?.post_count ?? 0 },
    { key: 'collections', label: '收藏', value: stats?.collection_count ?? 0 },
    { key: 'receivedLikes', label: '获赞', value: stats?.received_like_count ?? 0 },
    { key: 'receivedCollections', label: '被收藏', value: stats?.received_collect_count ?? 0 },
    { key: 'following', label: '关注', value: stats?.following_count ?? 0 },
    { key: 'followers', label: '粉丝', value: stats?.follower_count ?? 0 },
  ]
})
const emptyCopy = computed(() => tab.value === 'posts' ? (!props.cancelled && profile.value?.viewer.is_self ? '还没有发布动态' : '暂无可查看的动态') : tab.value === 'comments' ? '暂无可查看的评论' : '还没有可查看的赞同')
const metricEnabled = (key: string) => !props.cancelled || ['posts', 'following', 'followers'].includes(key)
function detail(post: { id: string }) { if (!isPersonallyHidden(post) && !deleting.value && swipe.canTap(post.id)) navigate(`/pages/index/detail?school=${encodeURIComponent(props.school)}&id=${encodeURIComponent(post.id)}`) }
function commentDetail(item: UserProfileComment) { if (!isPersonallyHidden(item) && !deleting.value && swipe.canTap(item.id)) navigate(`/pages/index/detail?school=${encodeURIComponent(props.school)}&id=${encodeURIComponent(item.post_id)}&comment=${encodeURIComponent(item.id)}`) }
async function select(kind: UserHomeTab) {
  if (kind === tab.value) return
  if (props.cancelled) { if (cancelledVisible.value) tab.value = kind; return }
  swipe.reset()
  const scroll = lists[kind].scroll
  actions.reset()
  await home.select(kind)
  await nextTick()
  uni.pageScrollTo({ scrollTop: scroll, duration: 0 })
}
function metric(key: string) {
  if (props.cancelled) {
    if (!cancelledVisible.value) return
    if (key === 'posts') { void select('posts'); return }
    if (key === 'following' || key === 'followers') {
      const path = cancelledHomePath(props.school, key)
      if (path) navigate(path)
    }
    return
  }
  if (key === 'posts') { void select('posts').then(() => uni.pageScrollTo({ selector: '.home-tabs', duration: 0 })); return }
  if (key === 'following' || key === 'followers') { navigate(`/pages/user/relations?school=${encodeURIComponent(props.school)}&user=${encodeURIComponent(props.user)}&kind=${key}`); return }
  if (key === 'collections') {
    if (profile.value?.viewer.is_self) navigate('/pages/index/search?view=collect')
    else uni.showToast({ title: '收藏内容仅本人可见', icon: 'none' })
    return
  }
  uni.showModal({ title: key === 'receivedLikes' ? '获赞统计' : '被收藏统计', content: key === 'receivedLikes' ? '当前公开可查看的本校帖子收到的有效点赞次数，不包含评论获赞。' : '当前公开可查看的本校帖子收到的有效收藏次数，不公开收藏者名单。', showCancel: false })
}
async function follow() {
  const value = profile.value
  if (!value?.viewer.can_follow || relationshipBusy.value) return
  const current = home.capture(), school = props.school, user = props.user, writeScope = scope()
  relationshipBusy.value = true; operationError.value = ''
  try {
    if (value.viewer.following && !await confirm(`取消关注 ${value.nickname}？`)) return
    if (!current()) return
    const result = await setUserFollow(school, user, !value.viewer.following)
    if (writeScope === scope() && school === schoolContext.id) invalidateFollow(writeScope, school)
    if (current()) home.accept(result)
  } catch (cause) { if (current()) operationError.value = handlePageError(cause) }
  finally { if (current()) relationshipBusy.value = false }
}
async function privacy() {
  const value = profile.value
  if (!value?.viewer.is_self || preferenceBusy.value) return
  const visibility = value.viewer.likes_visibility === 'private' ? 'public' : 'private'
  const current = home.capture()
  preferenceBusy.value = true; operationError.value = ''
  try {
    if (!await confirm(visibility === 'public' ? '公开后，本校成员可查看你赞同的帖子。确认公开？' : '将赞同列表设为仅本人可见？') || !current()) return
    const result = await communityApi.setProfilePreferences(props.school, visibility, value.preference_revision ?? 0)
    if (current()) { home.accept(result); await home.load('likes') }
  } catch (cause) {
    if (current()) { operationError.value = `设置结果需核对：${handlePageError(cause)}`; await home.header() }
  } finally { if (current()) preferenceBusy.value = false }
}
async function like(post: CommunityPost) {
  const current = home.capture(), kind = tab.value
  await actions.like(post)
  if (!current()) return
  if (kind === 'likes' && profile.value?.viewer.is_self) lists.likes.posts = lists.likes.posts.filter(item => !isPersonallyHidden(item) && item.liked !== false)
  await home.header()
}
function reset() { home.reset(); actions.reset(); swipe.reset(); deleting.value = undefined; relationshipBusy.value = false; preferenceBusy.value = false; operationError.value = '' }
async function show(refresh = false) {
  if (props.cancelled) return cancelledHome.show()
  contentClock.start()
  swipe.reset()
  relationshipBusy.value = false; preferenceBusy.value = false; operationError.value = ''; actions.reset()
  const scroll = refresh ? 0 : lists[tab.value].scroll
  const request = refresh ? home.refresh() : home.show(), current = home.capture()
  await request
  await nextTick()
  if (current() && profile.value) uni.pageScrollTo({ scrollTop: scroll, duration: 0 })
}
const stop = onScopeChange(reset)
watch(() => `${props.school}:${props.user}:${props.cancelled}`, () => { reset(); cancelledHome.reset(); if (home.isVisible()) void show() })
onUnmounted(() => { cancelledHome.reset(); home.hide(); stop() })
defineExpose({ show: () => show(), hide: () => { cancelledHome.reset(); contentClock.stop(); home.hide(); actions.reset(); swipe.reset(); deleting.value = undefined }, refresh: () => show(true), loadMore: () => { if (!props.cancelled) return home.loadMore() }, scroll: (top: number) => { if (!props.cancelled) lists[tab.value].scroll = top } })
</script>
<template>
  <view class="page compact-page user-home-page" @tap="swipe.reset">
    <PageStatus v-if="!profile" :busy="cancelled ? cancelledHome.loading.value : loading" :error="cancelled ? '' : error" @retry="show()" />
    <view v-if="cancelled ? !cancelledVisible && !cancelledHome.loading.value : unavailable" class="card unavailable"><text>该用户主页暂不可访问</text><button class="text-action lj-button--plain" @tap="navigate('/pages/tabs/home')">返回校园发现</button></view>
    <template v-if="cancelledVisible || (!cancelled && profile && !unavailable)">
      <view class="card profile-card">
        <view class="identity">
          <button v-if="!cancelled && profile?.viewer.is_self" class="avatar-button lj-button--plain" aria-label="编辑我的头像" @tap="navigate('/pages/user/userInfo')"><CommunityUserAvatar :source="profile.avatar_url" :user="user" /></button>
          <CommunityUserAvatar v-else :source="cancelled ? null : profile?.avatar_url" :user="cancelled ? null : user" />
          <view class="identity-copy">
            <view class="profile-heading">
              <text class="profile-name">{{ cancelled ? '账户已注销' : profile?.nickname || '校园成员' }}</text>
              <VerificationBadges v-if="!cancelled" :badges="profile?.verification_badges" variant="profile" />
            </view>
            <VerificationBadges v-if="!cancelled" :badges="profile?.verification_badges" variant="labels" />
            <text v-if="!cancelled" class="muted school-name">{{ profile?.school_name }} · 本校社区</text>
          </view>
          <button v-if="!cancelled && profile?.viewer.is_self" class="relationship-button lj-button--plain" @tap="navigate('/pages/user/userInfo')">编辑资料</button>
          <button v-else-if="!cancelled && profile" class="relationship-button lj-button--plain" :class="{ followed: profile.viewer.following }" :disabled="relationshipBusy || !profile.viewer.can_follow" @tap="follow">{{ profile.viewer.following ? (profile.viewer.followed_by ? '互相关注' : '已关注') : '＋ 关注' }}</button>
        </view>
        <view class="stats">
          <template v-for="item in metrics" :key="item.key">
            <button v-if="metricEnabled(item.key)" class="stat lj-button--plain" :aria-label="`${item.label} ${item.value}，查看详情`" @tap="metric(item.key)"><text class="stat-number">{{ item.value.toLocaleString() }}</text><text class="stat-label">{{ item.label }}</text></button>
            <view v-else class="stat"><text class="stat-number">{{ item.value }}</text><text class="stat-label">{{ item.label }}</text></view>
          </template>
        </view>
        <text v-if="!cancelled" class="scope-note">{{ profile?.viewer.is_self ? '本校数据 · 部分非公开内容仅自己可见' : '仅统计当前可查看的本校内容' }}</text>
      </view>
      <text v-if="operationError" class="error" role="alert">{{ operationError }}</text>
      <view class="home-tabs"><SelectionTabs :items="tabs" :model-value="tab" label="个人主页内容分类" id-prefix="user-home" @select="select" /></view>
      <view v-if="cancelled" class="card privacy-state"><text>{{ emptyCopy }}</text></view>
      <view v-else-if="tab === 'likes' && profile && !profile.viewer.can_view_likes" class="card privacy-state"><text class="title">赞同列表仅本人可见</text><text class="muted">每个人都可以选择是否公开自己喜欢的内容。</text></view>
      <template v-else-if="profile">
        <PageWindow :page="currentList.page" :busy="currentList.busy" anchor=".home-tabs" @previous="target => home.load(tab, false, target)" />
        <view v-if="tab === 'likes'" class="list-note"><text>按帖子发布时间排序{{ profile.viewer.is_self ? (profile.viewer.likes_visibility === 'private' ? ' · 仅自己可见' : ' · 本校成员可见') : '' }}</text><button v-if="profile.viewer.is_self" class="text-action lj-button--plain" :disabled="preferenceBusy" @tap="privacy">管理可见性</button></view>
        <PageStatus :busy="currentList.busy && !currentList.loaded" :error="currentList.error" @retry="home.retry(tab)" />
        <template v-if="tab === 'comments'">
          <HomeDeletionRow v-for="item in currentList.comments" :key="item.id" :enabled="canDelete(item)" :expanded="expandedDeletion === item.id" :busy="!!deleting" :label="deleteLabel(deletionKind(item))" @start="swipe.start(item.id, $event)" @move="swipe.move(item.id, $event)" @end="swipe.end(item.id)" @cancel="swipe.reset" @remove="removeItem(item)">
            <view v-if="!isPersonallyHidden(item)" class="card comment-summary" :class="{ 'comment-with-menu': canDelete(item) }">
            <button v-if="canDelete(item)" class="home-more lj-button--plain" aria-label="更多评论操作" :disabled="!!deleting" @tap.stop="removeItem(item, true)">⋯</button>
            <text class="muted" :aria-label="`${item.author_name}，发布于${formatContentTimestamp(item.created_at)}`">{{ item.author_name }} {{ item.parent_id ? '回复了评论' : '评论了帖子' }} · {{ formatContentTime(item.created_at, new Date(now)) }}</text>
            <EmojiText :text="item.content" :segments="item.content_segments" />
            <text v-if="item.audit_status !== 'approved'" class="muted">{{ item.audit_status === 'pending' ? '审核中 · 仅自己可见' : '审核未通过 · 仅自己可见' }}</text>
            <button class="comment-reference lj-button--plain" :disabled="!item.can_open_post" @tap.stop="commentDetail(item)"><EmojiText :text="item.post.title || item.post.excerpt" :segments="item.post.title ? item.post.title_segments : item.post.excerpt_segments" /><text>查看原帖与评论 ›</text></button>
            </view>
          </HomeDeletionRow>
        </template>
        <template v-else>
          <HomeDeletionRow v-for="post in currentList.posts" :key="post.id" :enabled="canDelete(post)" :expanded="expandedDeletion === post.id" :busy="!!deleting" :label="deleteLabel('post')" @start="swipe.start(post.id, $event)" @move="swipe.move(post.id, $event)" @end="swipe.end(post.id)" @cancel="swipe.reset" @remove="removeItem(post)">
            <PostCard :post="post" :school="school" :user-id="session.user?.id" :mine="profile.viewer.is_self && tab === 'posts'" :busy="actions.pending.value.includes(post.id)" :uncertain="actions.unconfirmed.value.includes(post.id)" :error="actions.errors.value[post.id]" @open="detail" @comment="detail" @like="like" @retry="actions.retry" @more="actions.more($event, session.user?.id)" @restore="actions.restore" @open-author="openUserHome">
              <template v-if="canDelete(post)" #more><button class="home-more lj-button--plain" aria-label="更多帖子操作" :disabled="!!deleting || actions.pending.value.includes(post.id)" @tap.stop="postMenu(post)">⋯</button></template>
            </PostCard>
          </HomeDeletionRow>
        </template>
        <view v-if="currentList.loaded && !currentList.busy && !currentList.error && !currentList.posts.length && !currentList.comments.length" class="card privacy-state"><text>{{ emptyCopy }}</text></view>
        <button v-if="currentList.more" class="text-action load-more lj-button--plain" :disabled="currentList.busy" @tap="home.loadMore">{{ currentList.busy ? '加载中…' : '加载更多' }}</button>
        <text v-else-if="currentList.loaded && currentList.posts.length + currentList.comments.length" class="end-note">已经到底了</text>
      </template>
    </template>
    <PhoneBindingPanel v-if="!cancelled" ref="phone" />
  </view>
</template>
<style scoped>
.identity { display: flex; align-items: center; gap: 20rpx; }
.identity-copy { flex: 1; min-width: 0; }
.profile-heading { display: flex; align-items: center; gap: 8rpx; min-width: 0; }
.profile-name { min-width: 0; font-size: 36rpx; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.school-name { display: block; font-size: 24rpx; }
.avatar-button { padding: 0; margin: 0; border: 0; background: transparent; flex-shrink: 0; }
.relationship-button { min-height: 44px; min-width: 80px; padding: 0 16rpx; margin: 0; font-size: 24rpx; background: var(--primary, #177d69); color: #fff; border: 0; }
.relationship-button.followed { background: #eef5ef; color: #177d69; }
.stats { display: grid; grid-template-columns: repeat(3, 1fr); margin-top: 24rpx; }
.stat { min-height: 88rpx; padding: 12rpx 0; margin: 0; border: 0; background: transparent; display: flex; flex-direction: column; align-items: center; }
.stat-number { font-size: 38rpx; font-weight: 600; line-height: 1.4; }
.stat-label { font-size: 24rpx; color: #737780; line-height: 1.5; }
.scope-note, .end-note { display: block; text-align: center; color: #8b8e97; font-size: 22rpx; padding: 12rpx 0; }
.home-tabs { position: sticky; top: 0; z-index: 2; background: #fff; }
.home-tabs :deep(.selection-tab) { min-height: 44px; }
.privacy-state { display: flex; flex-direction: column; gap: 20rpx; padding: 80rpx 24rpx !important; text-align: center; }
.list-note { display: flex; align-items: center; justify-content: space-between; font-size: 24rpx; color: #737780; gap: 12rpx; padding: 8rpx; }
.text-action { min-height: 44px; min-width: 44px; margin: 0; padding: 0 8rpx; font-size: 24rpx; color: var(--primary, #177d69); background: transparent; border: 0; }
.comment-summary { display: flex; flex-direction: column; gap: 20rpx; font-size: 28rpx; line-height: 1.7; }
.comment-summary { position: relative; }
.comment-with-menu { padding-top: 44px; }
.comment-summary .home-more { position: absolute; top: 0; right: 8px; }
.home-more { display: flex; align-items: center; justify-content: center; flex: 0 0 44px; width: 44px; min-height: 44px; margin: 0; padding: 0; color: #516175; }
.comment-reference { display: flex; flex-direction: column; text-align: left; gap: 8rpx; padding: 20rpx; margin: 0; background: #f5f6f8; color: #737780; border: 0; font-size: 24rpx; line-height: 1.7; }
.load-more { width: 100%; }
.avatar-button::after, .relationship-button::after, .stat::after, .text-action::after, .comment-reference::after, .load-more::after { border: 0; }
</style>
