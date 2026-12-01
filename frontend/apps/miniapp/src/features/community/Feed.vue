<script setup lang="ts">
import { mergePageWindow } from '../../shared/page-window'
import PageWindow from '../../shared/PageWindow.vue'
import { feedSummary } from './post-feed-card'
import { mapConcurrent } from '../../shared/concurrency'
import { recordPage } from '../statistics/activity'
import HomeOperations from '../operations/HomeOperations.vue'
import HomeShortcuts from '../operations/HomeShortcuts.vue'
import HotPosts from './HotPosts.vue'
import { isHotPostsHome } from './use-hot-posts'
const hotPosts = shallowRef<InstanceType<typeof HotPosts>>()
const pageVisible = ref(false)
let pageTurn = 0
const shortcuts = shallowRef<InstanceType<typeof HomeShortcuts>>()
const operations = shallowRef<InstanceType<typeof HomeOperations>>()
import { shallowRef, ref, computed, watch, onUnmounted, nextTick } from 'vue'
import { communityApi, homeMenuApi, type HomeMenu, type CommunityPost, type FeedFilter, type PostInteractionState } from './api'
import { requireSchool, schoolContext, scopeKey } from '../school-context/context'
import { invalidatedPosts, acknowledgePost, clearPostInvalidations } from './post-invalidations'
import { session } from '../identity/session'
import { usePage, navigate, handlePageError } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import AppIcon from '../../shared/AppIcon.vue'
import PostFeedCard from './PostFeedCard.vue'
import PhoneBindingPanel from '../miniapp-users/PhoneBindingPanel.vue'
import { createPostListActions } from './use-post-list-actions'
import { mergePostState, postStateVersion } from './post-invalidations'
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()
const props = defineProps<{
  initial?: 'feed' | 'following' | 'mine' | 'collect'
  searchPage?: boolean
  homePage?: boolean
  lockedMode?: boolean
}>()
const mode = ref(props.initial ?? 'feed'),
  search = ref(''),
  submittedSearch = ref(''),
  posts = shallowRef<CommunityPost[]>([]),
  page = ref(1),
  more = ref(false),
  menu = shallowRef<HomeMenu>(),
  selectedTag = ref('')
const menuError = ref('')
const qrcodeAvailable = ref(false)
const actions = createPostListActions({
  api: communityApi, posts, scope: () => `${scopeKey()}:${session.user?.id ?? ''}`,
  school: () => schoolContext.id, visible: () => pageVisible.value,
  beforePublicAction: () => phone.value?.ensure() ?? Promise.resolve(false),
  failure: cause => {
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'phone_verification_required') void phone.value?.open()
    return handlePageError(cause)
  },
})
let menuTurn = 0
watch(
  () => props.initial,
  (value) => {
    mode.value = value ?? 'feed'
  },
)
const school = computed(() => schoolContext.school)
const ownPostsPage = computed(() => props.lockedMode && props.initial === 'mine')
const personalPostsPage = computed(() => props.lockedMode && (props.initial === 'mine' || props.initial === 'collect'))
const hotPostsActive = computed(() => pageVisible.value && !!session.user && !!school.value && isHotPostsHome(!!props.homePage, !!props.searchPage, mode.value, search.value, selectedTag.value))
const { busy, error, run } = usePage(() => {
  actions.reset()
  clearPostInvalidations()
  posts.value = []
  page.value = 1
  more.value = false
  menu.value = undefined
  selectedTag.value = ''
  menuTurn++
  menuError.value = ''
})
async function loadMenu(validateSelection = false) {
  const turn = ++menuTurn, scope = scopeKey(), school = schoolContext.id
  menuError.value = ''
  try {
    const loaded = await homeMenuApi.public(school)
    if (turn !== menuTurn || scope !== scopeKey()) return
    menu.value = loaded
    if (validateSelection && selectedTag.value && !loaded.tags.some(tag => tag.name === selectedTag.value)) selectedTag.value = ''
  } catch (cause) {
    if (turn === menuTurn && scope === scopeKey()) menuError.value = handlePageError(cause)
  }
}
async function retryMenu() {
  const previousTag = selectedTag.value, turn = pageTurn, scope = scopeKey()
  await loadMenu(true)
  if (turn === pageTurn && scope === scopeKey() && previousTag !== selectedTag.value && !busy.value) void load()
}
function load(reset = true, retryAfterScopeRefresh = true, targetPage?: number, schoolReady = false): Promise<void> {
  return run(async (current) => {
    const visibilityTurn = pageTurn
    if (!schoolReady && !(await requireSchool())) return
    if (!current()) {
      if (retryAfterScopeRefresh) void load(true, false)
      return
    }
    const id = schoolContext.id,
      generation = schoolContext.generation,
      user = session.user?.id
    const scope = `${scopeKey()}:${user ?? ''}`
    const dirty = invalidatedPosts(scope, id)
    const refreshMenu = reset && !personalPostsPage.value
    const validateTag = refreshMenu && !!selectedTag.value
    if (validateTag) await loadMenu(true)
    if (!current() || visibilityTurn !== pageTurn || generation !== schoolContext.generation || id !== schoolContext.id || user !== session.user?.id) return
    const next = targetPage ?? (reset ? 1 : page.value + 1)
    const kind: FeedFilter['kind'] =
      personalPostsPage.value
        ? (ownPostsPage.value ? undefined : 'collect')
        : (mode.value === 'collect' || mode.value === 'following' ? mode.value : undefined)
    const stateVersion = postStateVersion()
    const pending = communityApi.postSummaries(id, {
      page: next,
      pageSize: 10,
      search: personalPostsPage.value ? submittedSearch.value : search.value,
      mine: personalPostsPage.value ? !!ownPostsPage.value : mode.value === 'mine',
      kind,
      tag: personalPostsPage.value ? '' : selectedTag.value,
    })
    if (refreshMenu && !validateTag) void loadMenu()
    const response = await pending
    if (
      current() &&
      visibilityTurn === pageTurn &&
      generation === schoolContext.generation &&
      id === schoolContext.id &&
      user === session.user?.id
    ) {
      posts.value = mergePageWindow(reset ? [] : posts.value, reset ? 0 : page.value, response.items.map(item => mergePostState(scope, feedSummary(item), stateVersion)), next)
      actions.loaded(response.items.map(item => item.id))
      page.value = next
      more.value = !!response.page?.has_more
      if (reset) dirty.forEach(item => acknowledgePost(scope, id, item.id, item.version))
    }
  })
}
function setMode(value: typeof mode.value) {
  if (busy.value || props.lockedMode) return
  mode.value = value
  void load()
}
function selectTag(tag: string) {
  if (busy.value) return
  selectedTag.value = tag
  void load()
}
function editSearch(event: unknown) { search.value = (event as { detail: { value: string } }).detail.value }
function submitSearch() {
  if (busy.value) return
  submittedSearch.value = search.value.trim()
  return load()
}
async function syncInvalidated(current: () => boolean) {
  const started = postStateVersion()
  const school = schoolContext.id
  const scope = `${scopeKey()}:${session.user?.id ?? ''}`
  const valid = () => current() && scope === `${scopeKey()}:${session.user?.id ?? ''}`
  const ids = new Set(posts.value.map(item => item.id))
  const dirty = invalidatedPosts(scope, school).filter(item => ids.has(item.id))
  if (!dirty.length) return
  const results = await mapConcurrent(dirty, async item => {
    try { return { item, state: await communityApi.interactionState(school, item.id), cause: undefined } }
    catch (cause) { return { item, state: undefined, cause } }
  }, valid)
  if (!valid()) return
  const latest = new Map(invalidatedPosts(scope, school).map(item => [item.id, item.version]))
  const changes = new Map<string, PostInteractionState | null>()
  const failures: unknown[] = []
  for (const { item, state, cause } of results) {
    if (latest.get(item.id) !== item.version) continue
    if (state) {
      const resolved = mergePostState(scope, state, started)
      const readable = mode.value === 'mine' || (resolved.audit_status === 'approved' && resolved.visibility === 'visible')
      const matches = readable && (mode.value !== 'collect' || resolved.collected) && (mode.value !== 'following' || resolved.author_followed)
      changes.set(item.id, matches ? resolved : null)
    } else if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 404) {
      changes.set(item.id, null)
    } else { failures.push(cause); continue }
    acknowledgePost(scope, school, item.id, item.version)
  }
  if (changes.size) posts.value = posts.value.flatMap(item => {
    const change = changes.get(item.id)
    return change === null ? [] : [change ? { ...item, ...change } : item]
  })
  if (failures.length) throw failures[0]
}
function detail(post: CommunityPost, comments = false) {
  navigate(`/pages/index/detail?school=${encodeURIComponent(schoolContext.id)}&id=${encodeURIComponent(post.id)}${comments ? '&intent=comments' : ''}`)
}
onUnmounted(() => { actions.reset(); pageTurn++; menuTurn++; pageVisible.value = false; hotPosts.value?.hide() })
defineExpose({
  share: actions.share,
  hide: () => { pageTurn++; menuTurn++; pageVisible.value = false; phone.value?.close(); hotPosts.value?.hide(); operations.value?.hide(); shortcuts.value?.hide() },
  show: async () => {
    const turn = ++pageTurn
    if (!(await requireSchool())) return
    if (turn !== pageTurn) return
    const activeSchool = schoolContext.id
    pageVisible.value = true
    uni.hideShareMenu?.({ hideShareItems: ['shareAppMessage', 'shareTimeline'] })
    void hotPosts.value?.show()
    void operations.value?.show()
    void shortcuts.value?.show()
    const scope = `${scopeKey()}:${session.user?.id ?? ''}`
    const dirty = invalidatedPosts(scope, activeSchool)
    const ids = new Set(posts.value.map(post => post.id))
    const queryChanged = dirty.some(item => item.content || (mode.value === 'following' && item.authorId) || (mode.value === 'collect' && !ids.has(item.id)))
    await (posts.value.length && !queryChanged
      ? run(syncInvalidated)
      : load(true, true, undefined, true))
    if (turn !== pageTurn || activeSchool !== schoolContext.id || error.value) return
    await nextTick()
    if (turn !== pageTurn || activeSchool !== schoolContext.id) return
    if (!error.value && activeSchool === schoolContext.id) recordPage('feed_open', activeSchool)
  },
  refresh: async () => {
    const turn = ++pageTurn
    if (!(await requireSchool(undefined, true)) || turn !== pageTurn) return
    const auxiliary = Promise.allSettled([hotPosts.value?.refresh(), operations.value?.refresh(), shortcuts.value?.refresh()])
    await load(true, true, undefined, true)
    if (turn !== pageTurn || error.value) return
    await nextTick()
    if (turn !== pageTurn) return
    await auxiliary
  },
  loadMore: () => {
    if (more.value) return load(false)
  },
})
</script>
<template>
  <PhoneBindingPanel ref="phone" />
  <view class="page compact-page feed-page">
    <HomeOperations v-if="homePage && !searchPage" ref="operations" @qrcode-available="qrcodeAvailable = $event" />
    <HomeShortcuts v-if="homePage && !searchPage" ref="shortcuts" />
    <text v-if="session.user?.bound_school_id && schoolContext.loaded && !schoolContext.school">
      学校暂不可用，请联系管理员
    </text>
    <view v-if="!homePage && !lockedMode" class="row spread">
      <text class="heading">{{ school?.name || '校园社区' }}</text>
    </view>
    <HotPosts v-if="homePage" ref="hotPosts" :active="hotPostsActive" />
    <view v-if="menuError" class="muted">分类暂未更新，不影响浏览帖子<button size="mini" :disabled="busy" @tap="retryMenu">重试分类</button></view>
    <text v-if="lockedMode" class="heading">{{ personalPostsPage ? (ownPostsPage ? '我的发布' : '我的收藏') : '关注动态' }}</text>
    <scroll-view v-if="!lockedMode" scroll-x class="feed-filters" :show-scrollbar="false">
    <view class="filter-strip tabs">
      <button v-if="homePage && !searchPage && qrcodeAvailable" class="school-group" aria-label="查看本校群二维码" hover-class="school-group-pressed" @tap.stop="operations?.manual()">本校群</button>
      <button
        size="mini"
        :disabled="busy"
        :class="{ selected: mode === 'feed' }"
        @tap="setMode('feed')"
      >
        发现
      </button>
      <button
        size="mini"
        :disabled="busy"
        :class="{ selected: mode === 'following' }"
        @tap="setMode('following')"
      >
        关注
      </button>
      <button
        size="mini"
        :disabled="busy"
        :class="{ selected: mode === 'collect' }"
        @tap="navigate('/pages/index/search?view=collect')"
      >
        收藏
      </button>
      <button
        size="mini"
        :disabled="busy"
        :class="{ selected: mode === 'mine' }"
        @tap="navigate('/pages/index/search?view=mine')"
      >
        我的发布
      </button>
    </view>
    </scroll-view>
    <scroll-view v-if="!personalPostsPage && menu && (menu.settings.latest_visible || menu.tags.length)" scroll-x class="feed-filters" :show-scrollbar="false">
      <view class="filter-strip">
        <button v-if="menu.settings.latest_visible" size="mini" :disabled="busy" :class="{selected: !selectedTag}" @tap="selectTag('')">{{ menu.settings.latest_label }}</button>
        <button v-for="tag in menu.tags" :key="tag.id" size="mini" :disabled="busy" :class="{selected: selectedTag === tag.name}" @tap="selectTag(tag.name)"><text v-if="tag.menu_status === 'hot'" class="hot-tag">热</text>{{ tag.name }}</button>
      </view>
    </scroll-view>
    <view v-if="!homePage" class="row feed-search">
      <input
        :value="search"
        :disabled="busy"
        class="input grow"
        :placeholder="personalPostsPage ? (ownPostsPage ? '搜索我的帖子' : '搜索我的收藏') : '搜索校园内容'"
        confirm-type="search"
        @input="editSearch"
        @confirm="submitSearch"
      />
      <button size="mini" :disabled="busy" @tap="submitSearch"><AppIcon name="search" :size="28" />搜索</button>
    </view>
    <view class="feed-list">
      <PageWindow :page="page" :busy="busy" @previous="target => load(false, true, target)" />
      <PostFeedCard v-for="post in posts" :key="post.id" :post="post" :school="schoolContext.id" :mine="mode === 'mine'" :busy="actions.pending.value.includes(post.id)" :error="actions.errors.value[post.id]" @open="detail" @comment="detail($event, true)" @like="actions.like" @retry="actions.retry" />
    </view>
    <PageStatus :busy="busy" :error="error" :empty="!posts.length" @retry="load()" />
    <button v-if="more" :disabled="busy" @tap="load(false)">{{ page % 3 === 0 ? '下一组' : '加载更多' }}</button>
  </view>
</template>
<style scoped>
.school-group { display: flex; align-items: center; justify-content: center; flex-shrink: 0; min-width: 44px; min-height: 44px; margin: 0; padding: 0 8rpx; font-size: var(--linjian-font-meta); font-weight: 400; line-height: 1.4; color: inherit; background: transparent; border: 0; border-radius: 12rpx; white-space: nowrap; }
.school-group::after { border: 0; }
.school-group-pressed { opacity: .65; }
.feed-list { display: flex; flex-direction: column; gap: var(--linjian-space-list); margin-top: 12rpx; }
.feed-filters { width: 100%; }
.filter-strip { display: flex; flex-wrap: nowrap; align-items: center; gap: 8rpx; }
.filter-strip button { flex-shrink: 0; min-height: 44px; margin: 0; padding: 0 16rpx; display: flex; align-items: center; line-height: 1.4; white-space: nowrap; }
.feed-search { flex-wrap: nowrap; }
.feed-search .input { width: auto; min-width: 0; }
.hot-tag { margin-right: 8rpx; color: #b45309; font-size: var(--linjian-font-caption); }
</style>
