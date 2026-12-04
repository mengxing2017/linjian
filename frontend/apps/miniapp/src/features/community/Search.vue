<script setup lang="ts">
import PageWindow from '../../shared/PageWindow.vue'
import AppIcon from '../../shared/AppIcon.vue'
import { computed, getCurrentInstance, nextTick, onUnmounted, ref, watch } from 'vue'
import { communityApi, type CommunityPost } from './api'
import { createPostSearch } from './use-post-search'
import { requireSchool, schoolContext, scopeKey, onScopeChange } from '../school-context/context'
import { session } from '../identity/session'
import { handlePageError, navigate } from '../../shared/use-page'
import PostFeedCard from './PostFeedCard.vue'
import PhoneBindingPanel from '../miniapp-users/PhoneBindingPanel.vue'
import { createPostListActions } from './use-post-list-actions'
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()
const focus = ref(false)
const calendarYear = ref(new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCFullYear())
const instance = getCurrentInstance()
const search = createPostSearch({
  api: communityApi,
  ensure: () => requireSchool(),
  scope: () =>
    schoolContext.id && session.user
      ? {
          key: `${scopeKey()}:${session.user.id}`,
          school: schoolContext.id,
          user: session.user.id,
        }
      : undefined,
  failure: handlePageError,
  onRead: ids => actions.loaded(ids),
})
const {
  draftKeyword,
  submittedKeyword,
  posts,
  page,
  hasMore,
  loading,
  loadingMore,
  error,
  moreError,
  inputError,
  ready,
} = search
const school = computed(() => schoolContext.school)
const actions = createPostListActions({
  api: communityApi, posts, scope: () => `${scopeKey()}:${session.user?.id ?? ''}`,
  school: () => schoolContext.id, visible: () => search.visible.value && ready.value,
  beforePublicAction: () => phone.value?.ensure() ?? Promise.resolve(false),
  onPreferenceChange: () => search.refresh(),
  failure: cause => {
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'phone_verification_required') void phone.value?.open()
    return handlePageError(cause)
  },
})
const stop = onScopeChange(() => { actions.reset(); search.scopeChanged() })
watch(
  () => session.user?.id,
  () => {
    search.clear()
    search.scopeChanged()
  },
  { flush: 'sync' },
)
let focusTurn = 0
async function focusInput() {
  const turn = ++focusTurn
  focus.value = false
  await nextTick()
  // Vue 更新后继续等待小程序原生视图完成更新，再请求键盘焦点。
  await instance?.proxy?.$nextTick()
  if (turn === focusTurn && search.visible.value) focus.value = true
}
function detail(post: CommunityPost, comments = false) {
  navigate(
    `/pages/index/detail?school=${encodeURIComponent(schoolContext.id)}&id=${encodeURIComponent(post.id)}${comments ? '&intent=comments' : ''}`,
  )
}
onUnmounted(() => {
  focusTurn++
  stop()
  actions.reset()
  search.dispose()
})
defineExpose({
  share: actions.share,
  show: async () => {
    calendarYear.value = new Date(Date.now() + 8 * 60 * 60 * 1000).getUTCFullYear()
    const showing = search.show()
    uni.hideShareMenu?.({ hideShareItems: ['shareAppMessage', 'shareTimeline'] })
    if (!submittedKeyword.value) void focusInput()
    await showing
  },
  hide: () => {
    focusTurn++
    focus.value = false
    phone.value?.close()
    search.hide()
  },
  refresh: search.refresh,
  loadMore: search.loadMore,
})
</script>
<template>
  <PhoneBindingPanel ref="phone" />
  <view class="page compact-page post-search">
    <text class="muted">当前学校：{{ school?.name || '学校暂不可用' }}</text>
    <view class="row search-controls">
      <view class="input grow lj-field"><input class="lj-field__input" placeholder-class="lj-placeholder"
        v-model="draftKeyword"

        :focus="focus"
        :maxlength="-1"
        placeholder="搜索帖子标题或正文"
        confirm-type="search"
        @confirm="search.submit()"
        @focus="focus = true"
        @blur="focus = false"
      /></view>
      <button class="search-button" v-if="draftKeyword || submittedKeyword" size="mini" @tap="search.clear()">
        清空
      </button>
      <button class="search-button" size="mini" :disabled="!ready" @tap="search.submit()"><AppIcon name="search" :size="28" />搜索</button>
    </view>
    <text v-if="inputError" class="muted" role="alert">{{ inputError }}</text>
    <text v-if="loading" class="search-status">搜索中…</text>
    <view v-else-if="error" class="search-status">
      <text>{{ error }}</text>
      <button size="mini" @tap="submittedKeyword ? search.refresh() : search.show()">重试</button>
    </view>
    <text v-else-if="!submittedKeyword" class="search-status">输入关键词开始搜索</text>
    <text v-else-if="page && !posts.length" class="search-status">
      暂无相关帖子，换个关键词试试
    </text>
    <view v-if="actions.lastDisliked.value" class="preference-notice"><text>已不喜欢</text><button size="mini" :disabled="actions.pending.value.includes(actions.lastDisliked.value.id)" @tap="actions.undoDislike">撤销</button></view>
    <text v-if="actions.preferenceError.value" class="error">{{ actions.preferenceError.value }}</text>
    <view class="search-results">
      <PageWindow :page="page" :busy="loading || loadingMore" @previous="search.loadPage" />
      <PostFeedCard v-for="post in posts" :key="post.id" :post="post" :calendar-year="calendarYear" :school="schoolContext.id" :user-id="session.user?.id" :busy="actions.pending.value.includes(post.id)" :error="actions.errors.value[post.id]" @open="detail" @comment="detail($event, true)" @like="actions.like" @retry="actions.retry" @dislike="actions.dislike" />
    </view>
    <text v-if="loadingMore" class="search-status">加载中…</text>
    <view v-else-if="moreError" class="search-status">
      <text>{{ moreError }}</text>
      <button size="mini" @tap="search.loadMore()">重试加载</button>
    </view>
    <button class="lj-button--multiline" v-else-if="hasMore" :disabled="loading" @tap="search.loadMore()">{{ page % 3 === 0 ? '下一组' : '加载更多' }}</button>
    <text v-else-if="page && posts.length && !loading && !error" class="search-status">
      没有更多帖子了
    </text>
  </view>
</template>
<style scoped>
.preference-notice { display: flex; align-items: center; justify-content: center; gap: 12rpx; color: #737780; font-size: 24rpx; }
.preference-notice button { min-height: 44px; min-width: 44px; background: transparent; border: 0; font-size: 14px; line-height: 20px; margin: 0; }
.preference-notice button::after { border: 0; }
.search-status {
  display: block;
  text-align: center;
  padding: 32rpx 0;
}
.search-results { display: flex; flex-direction: column; gap: var(--linjian-space-list); }
</style>
