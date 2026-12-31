<script setup lang="ts">
import SearchControls from '../../shared/SearchControls.vue'
import { recordPerformance } from '../../shared/performance'
import { createFileCancellation } from '../../shared/file-cache'
import { mergePageWindow } from '../../shared/page-window'
import { createNextPageBuffer } from './next-page-buffer'
import PageWindow from '../../shared/PageWindow.vue'
import { isListPostReadable } from './post-status'
import { feedSummary } from './post-feed-card'
import { clearHomeFeed, forgetHomeFeedPost, readHomeFeed, writeHomeFeed } from './home-feed-cache'
import { mapConcurrent } from '../../shared/concurrency'
import { recordPage } from '../statistics/activity'
import HomeOperations from '../operations/HomeOperations.vue'
import HotPosts from './HotPosts.vue'
import { isHotPostsHome } from './use-hot-posts'
const hotPosts = shallowRef<InstanceType<typeof HotPosts>>()
const pageVisible = ref(false)
import { provideContentClock } from '../../shared/use-content-clock'
const contentClock = provideContentClock()
let pageTurn = 0
const operations = shallowRef<InstanceType<typeof HomeOperations>>()
import { shallowRef, ref, computed, getCurrentInstance, onUnmounted, nextTick, provide, triggerRef, watch } from 'vue'
import { isContentHidden, isPersonallyHidden, communityApi, type PostListItem as CommunityPost, type FeedFilter, type PostInteractionState } from './api'
import { cachedHomeMenu, readHomeMenu, type MenuDisplay } from './home-menu-display'
import { displayDenied } from '../../shared/display-snapshots'
import { requireSchool, schoolContext, scopeKey } from '../school-context/context'
import { maskPostList as filterVisiblePosts, markPostHidden, invalidatedPosts, acknowledgePost, clearPostInvalidations, followVersion, onPostInvalidated, postRefreshVersion } from './post-invalidations'
import { session } from '../identity/session'
import { usePage, navigate, handlePageError } from '../../shared/use-page'
import PageStatus from '../../shared/PageStatus.vue'
import AppIcon from '../../shared/AppIcon.vue'
import PostCard from './post-presentation/post-card/PostCard.vue'
import { isCancelledAuthor, openUserHome } from './user-home-navigation'
import PhoneBindingPanel from '../miniapp-users/PhoneBindingPanel.vue'
import { createPostListActions } from './use-post-list-actions'
import { mergePostState, postStateVersion } from './post-invalidations'
const phone = ref<InstanceType<typeof PhoneBindingPanel>>()
const props = defineProps<{
  initial?: 'feed' | 'following' | 'mine' | 'collect'
  searchPage?: boolean
  homePage?: boolean
  lockedMode?: boolean
  stickyTop?: number
  showBackTop?: boolean
  returningTop?: boolean
  feedScrolled?: boolean
}>()
const emit = defineEmits<{ backTop: [] }>()
const instance = getCurrentInstance()
let positioningTurn = 0
const obscured = computed(() => !!operations.value?.obscured || !!phone.value?.visible)
async function positionFeed(current = () => true) {
  if (!props.homePage || !pageVisible.value || !current()) return
  const turn = ++positioningTurn, visibilityTurn = pageTurn, scope = scopeKey()
  await nextTick()
  if (turn !== positioningTurn || visibilityTurn !== pageTurn || !pageVisible.value || scope !== scopeKey() || typeof uni.createSelectorQuery !== 'function') return
  const query = uni.createSelectorQuery().in(instance?.proxy)
  query.select('.feed-list').boundingClientRect()
  query.select('.home-filter-dock').boundingClientRect()
  query.selectViewport().scrollOffset(() => {})
  await new Promise<void>(resolve => query.exec(results => {
    resolve()
    if (turn !== positioningTurn || visibilityTurn !== pageTurn || !pageVisible.value || scope !== scopeKey() || !current()) return
    const [list, filters, viewport] = results as [{ top?: number } | null, { height?: number } | null, { scrollTop?: number } | null]
    if (!Number.isFinite(list?.top) || !Number.isFinite(viewport?.scrollTop)) return
    const offset = (props.stickyTop ?? 0) + (filters?.height ?? 0)
    void uni.pageScrollTo({ scrollTop: Math.max(0, list!.top! + viewport!.scrollTop! - offset), duration: 0 })
  }))
}
function backTop() {
  if (!pageVisible.value || obscured.value) return
  positioningTurn++
  emit('backTop')
}
const mode = computed(() => props.homePage ? 'feed' : (props.initial ?? 'feed'))
const discoveryPage = computed(() => mode.value === 'feed')
const followingPage = computed(() => mode.value === 'following')
const prefetchPilot = { home: true, following: true }
const prefetchEnabled = computed(() => !props.searchPage && (props.homePage ? prefetchPilot.home : followingPage.value && prefetchPilot.following))
const nextPage = createNextPageBuffer<{ response: Awaited<ReturnType<typeof communityApi.postSummaries>>; stateVersion: number }>()
let lastScrollTop = 0, touchScrollAt = -Infinity, scrolledPage = 0, nearTail = false
let attemptedPrefetch = ''
let loadedFollowVersion = 0, loadedRefreshVersion = 0
let showing: Promise<void> | undefined
let request: ReturnType<typeof createFileCancellation> | undefined
let menuRequest: ReturnType<typeof createFileCancellation> | undefined
const preparing = ref(true), loaded = ref(false), preparationError = ref('')
const search = ref(''),
  submittedSearch = ref(''),
  posts = shallowRef<CommunityPost[]>([]),
  page = ref(1),
  more = ref(false),
  menu = shallowRef<MenuDisplay>(),
  selectedTag = ref('')
const menuError = ref('')
const menuLoading = ref(false)
const menuConfirmed = ref(false)
const silentEntry = ref(false)
const defaultHomeFeed = computed(() => !!props.homePage && !props.searchPage && !selectedTag.value && !submittedSearch.value)
const postsById = computed(() => new Map(posts.value.map(post => [post.id, post])))
const postIds = computed<string[]>(previous => {
  const ids = posts.value.map(post => post.id)
  return previous?.length === ids.length && ids.every((id, index) => id === previous[index]) ? previous : ids
})
provide('linjian:feed-posts', postsById)
const switching = ref(false), dragging = ref(false), reconciling = ref(false), bannerSwitching = ref(false)
provide('linjian:feed-switching', switching)
provide('linjian:banner-switching', bannerSwitching)
const updateNotice = ref<'' | '有更新' | '继续更新' | '重试更新'>('')
const updateLabel = computed(() => busy.value || switching.value ? '更新中…' : updateNotice.value === '有更新' ? '查看更新' : updateNotice.value)
interface Candidate {
  items: () => CommunityPost[]
  valid: () => boolean
  finish: (keepWindow?: boolean) => void
}
let candidate: Candidate | undefined
let refreshTurn = 0
const renderedQuery = ref('')
const renderedScope = ref('')
let firstPageItems: CommunityPost[] = []
const queryKey = () => JSON.stringify([mode.value, selectedTag.value, submittedSearch.value])
const feedScope = () => `${scopeKey()}:${schoolContext.id}:${session.user?.id ?? ''}`
const sameFeed = computed(() => renderedScope.value === feedScope() && renderedQuery.value === queryKey())
const confirmedFeed = computed(() => sameFeed.value && loaded.value)
const showingCachedFeed = computed(() => sameFeed.value && ((silentEntry.value && (loaded.value || posts.value.length > 0)) || (defaultHomeFeed.value && (switching.value || !!updateNotice.value) && posts.value.length > 0)))
const actions = createPostListActions({
  api: communityApi, posts, scope: () => `${scopeKey()}:${session.user?.id ?? ''}`,
  school: () => schoolContext.id, visible: () => pageVisible.value,
  beforePublicAction: () => phone.value?.ensure() ?? Promise.resolve(false),
  readable: post => isListPostReadable(post, mode.value === 'mine', session.user?.id) && (mode.value !== 'collect' || !('collected' in post) || post.collected !== false),
  failure: cause => {
    if (cause && typeof cause === 'object' && 'code' in cause && cause.code === 'phone_verification_required') void phone.value?.open()
    return handlePageError(cause)
  },
})
let menuTurn = 0
const school = computed(() => schoolContext.school)
const ownPostsPage = computed(() => mode.value === 'mine')
const personalPostsPage = computed(() => mode.value === 'mine' || mode.value === 'collect')
const hotPostsEligible = computed(() => !!session.user && !!school.value && isHotPostsHome(!!props.homePage, !!props.searchPage, mode.value, search.value, selectedTag.value))
const hotPostsActive = computed(() => pageVisible.value && hotPostsEligible.value)
const followingReady = computed(() => followingPage.value && confirmedFeed.value)
const { busy, error, run, cancel } = usePage(() => {
  resetPrefetch()
  clearCandidate()
  reconciling.value = false
  renderedQuery.value = ''
  renderedScope.value = ''
  firstPageItems = []
  request?.abort()
  menuRequest?.abort()
  loaded.value = false
  preparing.value = false
  preparationError.value = '页面环境已变化，请重试'
  actions.reset()
  clearPostInvalidations()
  posts.value = []
  page.value = 1
  more.value = false
  menu.value = undefined
  selectedTag.value = ''
  search.value = ''; submittedSearch.value = ''; loadedFollowVersion = 0
  menuTurn++
  menuError.value = ''
  menuLoading.value = false
  menuConfirmed.value = false
  silentEntry.value = false
})
const popupReady = computed(() => pageVisible.value && loaded.value && !preparing.value && !busy.value && !switching.value && !reconciling.value && !updateNotice.value && !error.value && !preparationError.value && (!discoveryPage.value || (menuConfirmed.value && !menuLoading.value && !menuError.value)))
const prefetchEligible = computed(() => prefetchEnabled.value && confirmedFeed.value && popupReady.value && more.value && posts.value.length > 0 && !obscured.value && !props.returningTop)

function clearCandidate() {
  refreshTurn++
  candidate = undefined
  updateNotice.value = ''
  switching.value = false
}
watch([queryKey, () => session.user?.id], () => { clearCandidate(); reconciling.value = false }, { flush: 'sync' })
watch([queryKey, feedScope], resetPrefetch, { flush: 'sync' })
const stopInvalidation = onPostInvalidated(({ scope, school, id }) => {
  if (scope !== `${scopeKey()}:${session.user?.id ?? ''}` || school !== schoolContext.id) return
  const changed = invalidatedPosts(scope, school, [id])[0]
  if (changed?.content || (followingPage.value && changed?.authorId)) resetPrefetch()
  if (defaultHomeFeed.value && changed?.content) {
    const index = posts.value.findIndex(post => post.id === id)
    if (index >= 0) changeRow(index, 1)
  }
})

function changeRow(index: number, count: number, post?: CommunityPost) {
  if (post) posts.value.splice(index, count, post)
  else posts.value.splice(index, count)
  triggerRef(posts)
}
function sameValue(before: unknown, after: unknown): boolean {
  if (before === after) return true
  if (Array.isArray(before) || Array.isArray(after)) {
    return Array.isArray(before) && Array.isArray(after) && before.length === after.length && before.every((item, index) => sameValue(item, after[index]))
  }
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return false
  const first = before as Record<string, unknown>, second = after as Record<string, unknown>
  const keys = Object.keys(first)
  return keys.length === Object.keys(second).length && keys.every(key => Object.prototype.hasOwnProperty.call(second, key) && sameValue(first[key], second[key]))
}
function sameCard(before: CommunityPost, after: CommunityPost, stableLayout = false) {
  if (!stableLayout) return sameValue(before, after)
  const first = before as unknown as Record<string, unknown>, second = after as unknown as Record<string, unknown>
  return [...new Set([...Object.keys(first), ...Object.keys(second)])].every(key =>
    ['like_count', 'comment_count', 'liked'].includes(key) || sameValue(first[key], second[key]))
}
function sameRows(before: CommunityPost[], after: CommunityPost[], stableLayout = false) {
  return before.length === after.length && before.every((post, index) => sameCard(post, after[index], stableLayout))
}
function reuseCard(before: CommunityPost, after: CommunityPost): CommunityPost {
  if (sameCard(before, after)) return before
  if (!('images' in before) || !('images' in after)) return after
  return {
    ...after,
    images: sameValue(before.images, after.images) ? before.images : after.images,
    image_items: sameValue(before.image_items, after.image_items) ? before.image_items : after.image_items,
    image_asset_ids: sameValue(before.image_asset_ids, after.image_asset_ids) ? before.image_asset_ids : after.image_asset_ids,
  }
}
function commitRows(target: CommunityPost[], reuse: boolean) {
  const current = reuse ? postsById.value : undefined
  const rows = target.map(post => {
    const before = current?.get(post.id)
    return before ? reuseCard(before, post) : post
  })
  if (rows.length !== posts.value.length || rows.some((post, index) => post !== posts.value[index])) posts.value = rows
}
function updateRow(target: CommunityPost[]) {
  const targetIds = new Set(target.map(post => post.id))
  for (const [index, post] of target.entries()) {
    const current = posts.value[index]
    if (current?.id === post.id) {
      const next = reuseCard(current, post)
      if (next !== current) { changeRow(index, 1, next); return true }
      continue
    }
    const oldIndex = posts.value.findIndex(item => item.id === post.id)
    if (current && !targetIds.has(current.id) && oldIndex >= 0) { changeRow(index, 1); return true }
    if (oldIndex < 0) changeRow(index, 0, post)
    else {
      posts.value.splice(oldIndex, 1)
      posts.value.splice(index, 0, post)
      triggerRef(posts)
    }
    return true
  }
  if (posts.value.length > target.length) { changeRow(target.length, 1); return true }
  return false
}
async function viewStep() {
  await instance?.proxy?.$nextTick()
  if ('wx' in globalThis && typeof uni.createSelectorQuery === 'function') {
    await new Promise<void>(resolve => {
      const query = uni.createSelectorQuery().in(instance?.proxy)
      query.select('.feed-list').boundingClientRect()
      query.exec(() => resolve())
    })
  }
}
async function applyCandidate(explicit: boolean, safeOnly = false) {
  const update = candidate
  if (!update?.valid() || switching.value) return
  const turn = ++refreshTurn
  const started = Date.now()
  let steps = 0
  const current = () => refreshTurn === turn && update === candidate && update.valid()
  switching.value = true
  try {
    while (current() && bannerSwitching.value) await viewStep()
    if (explicit && (props.feedScrolled || page.value > 1)) {
      await positionFeed(() => current() && !dragging.value && !obscured.value)
    }
    while (current() && !dragging.value && !obscured.value) {
      const items = update.items()
      if (safeOnly) {
        const index = posts.value.findIndex(post => {
          const next = items.find(item => item.id === post.id)
          return next && sameCard(post, next, true) && !sameCard(post, next)
        })
        if (index < 0) break
        changeRow(index, 1, reuseCard(posts.value[index], items.find(item => item.id === posts.value[index].id)!))
      } else {
        if (!updateRow(items)) break
        reconciling.value = true
      }
      await viewStep()
      steps++
      if (steps === 1 && current()) recordPerformance({ stage: 'feed_switch', durationMs: Date.now() - started, outcome: 'first_item', count: steps })
    }
    if (!current()) return
    const items = update.items()
    const complete = page.value === 1 || !safeOnly
    if (complete && sameRows(posts.value, items)) {
      const resetWindow = page.value > 3
      update.finish()
      reconciling.value = false
      candidate = undefined
      updateNotice.value = ''
      if (resetWindow) await nextTick()
      if (steps) recordPerformance({ stage: 'feed_switch', durationMs: Date.now() - started, outcome: 'applied', count: steps })
    } else if (safeOnly && page.value > 1 && !reconciling.value && sameRows(firstPageItems, items, true)) {
      candidate = undefined
      updateNotice.value = ''
    } else updateNotice.value = explicit || !safeOnly ? '继续更新' : '有更新'
  } finally {
    if (turn === refreshTurn) switching.value = false
  }
}
async function requestUpdate() {
  if (busy.value || switching.value || obscured.value || dragging.value) return
  if (candidate?.valid()) {
    await applyCandidate(updateNotice.value !== '继续更新')
  } else {
    await load(true, true, undefined, false, 15000, true, true)
  }
}
const selectedFilterAnchor = computed(() => {
  const tag = menu.value?.tags.find(item => item.name === selectedTag.value)
  if (tag) return `home-tag-${tag.id}`
  return menu.value?.settings.latest_visible ? 'home-tag-latest' : ''
})
for (const child of [hotPosts, operations]) {
  watch([child, pageVisible], ([target, active], previous) => {
    if (target && active && (!previous || target !== previous[0] || !previous[1])) {
      const turn = pageTurn
      void Promise.resolve().then(() => { if (turn === pageTurn && pageVisible.value && child.value === target) return target.show() }).catch(() => {})
    }
  }, { flush: 'post' })
}
async function loadMenu(validateSelection = false) {
  const turn = ++menuTurn, scope = scopeKey(), school = schoolContext.id
  menuRequest?.abort()
  const cancellation = createFileCancellation()
  menuRequest = cancellation
  menuError.value = ''
  menuLoading.value = true
  if (!menuConfirmed.value && !menu.value) menu.value = cachedHomeMenu(school)?.value
  menuConfirmed.value = false
  try {
    const loaded = await readHomeMenu(school, cancellation.signal)
    if (turn !== menuTurn || scope !== scopeKey()) return
    menu.value = loaded
    menuConfirmed.value = true
    if (validateSelection && selectedTag.value && !loaded.tags.some(tag => tag.name === selectedTag.value)) selectedTag.value = ''
  } catch (cause) {
    if (turn === menuTurn && scope === scopeKey()) {
      if (displayDenied(cause)) menu.value = undefined
      menuError.value = handlePageError(cause)
    }
  } finally {
    if (menuRequest === cancellation) { menuRequest = undefined; menuLoading.value = false }
  }
}
async function retryMenu() {
  const previousTag = selectedTag.value, turn = pageTurn, scope = scopeKey()
  await loadMenu(true)
  if (turn === pageTurn && scope === scopeKey() && previousTag !== selectedTag.value && !busy.value) void load()
}
function filterForPage(page: number): FeedFilter {
  return {
    page, pageSize: 10, search: submittedSearch.value, mine: ownPostsPage.value,
    kind: personalPostsPage.value ? (ownPostsPage.value ? undefined : 'collect') : followingPage.value ? 'following' : undefined,
    tag: discoveryPage.value ? selectedTag.value : '',
  }
}
function resetPrefetch() {
  scrolledPage = 0
  touchScrollAt = -Infinity
  attemptedPrefetch = ''
  nextPage.invalidate()
}
function prefetchKey(query: FeedFilter) {
  return JSON.stringify([feedScope(), schoolContext.generation, queryKey(), query, postRefreshVersion(),
    followingPage.value ? followVersion(`${scopeKey()}:${session.user?.id ?? ''}`, schoolContext.id) : undefined])
}
function tryPrefetch() {
  if (!prefetchEligible.value || !nearTail || scrolledPage !== page.value) return
  const query = filterForPage(page.value + 1), school = schoolContext.id, key = prefetchKey(query)
  if (attemptedPrefetch === key) return
  attemptedPrefetch = key
  const stateVersion = postStateVersion(), started = Date.now()
  if (nextPage.start(key, async signal => {
    try {
      const response = await communityApi.postSummaries(school, query, signal)
      if (!signal.aborted) recordPerformance({ stage: 'feed_prefetch', outcome: 'ready', durationMs: Date.now() - started })
      return { response, stateVersion }
    } catch (cause) {
      if (!signal.aborted) recordPerformance({ stage: 'feed_prefetch', outcome: 'error', durationMs: Date.now() - started })
      throw cause
    }
  })) recordPerformance({ stage: 'feed_prefetch', outcome: 'started', durationMs: 0 })
}
function touchFeed() {
  dragging.value = true
  if (prefetchEnabled.value) touchScrollAt = Date.now()
}
function scroll(top: number) {
  if (!Number.isFinite(top)) return
  if (top > lastScrollTop && Date.now() - touchScrollAt <= 800 && prefetchEligible.value) {
    scrolledPage = page.value
    tryPrefetch()
  }
  lastScrollTop = top
}
watch([prefetchEligible, page], ([eligible], _, cleanup) => {
  nearTail = false
  if (!eligible || !instance?.proxy || typeof uni.createIntersectionObserver !== 'function') return
  let current = true
  let observer: ReturnType<typeof uni.createIntersectionObserver> | undefined
  cleanup(() => { current = false; observer?.disconnect() })
  try {
    observer = uni.createIntersectionObserver(instance.proxy, { nativeMode: true } as Parameters<typeof uni.createIntersectionObserver>[1])
    observer.relativeToViewport({ bottom: 300 }).observe('.feed-prefetch-tail', result => {
      if (!current) return
      nearTail = result.intersectionRatio > 0
      if (nearTail) tryPrefetch()
    })
  } catch { current = false; observer?.disconnect(); observer = undefined }
}, { flush: 'post' })
function load(reset = true, retryAfterScopeRefresh = true, targetPage?: number, schoolReady = false, timeoutMs = 15000, forceSchool = false, silent = false): Promise<void> {
  if (switching.value) return Promise.resolve()
  if (reset || targetPage !== undefined) resetPrefetch()
  else { scrolledPage = 0; touchScrollAt = -Infinity }
  preparationError.value = ''
  const quiet = silent || (reset && (confirmedFeed.value || (defaultHomeFeed.value && sameFeed.value && posts.value.length > 0)))
  silentEntry.value = quiet
  const started = Date.now()
  let ownRequest: ReturnType<typeof createFileCancellation> | undefined
  let releasePrefetch: (() => void) | undefined
  let preferenceReload = false
  return run(async (current) => {
    const visibilityTurn = pageTurn, startingScope = scopeKey()
    preparing.value = false
    if (!schoolReady && !(await requireSchool(undefined, forceSchool))) throw new Error('学校检查未完成，请重试')
    if (!current()) {
      if (retryAfterScopeRefresh && visibilityTurn === pageTurn && startingScope !== scopeKey()) void load(true, false)
      return
    }
    const id = schoolContext.id,
      generation = schoolContext.generation,
      user = session.user?.id
    const scope = `${scopeKey()}:${user ?? ''}`
    const dirty = invalidatedPosts(scope, id)
    const refreshMenu = reset && discoveryPage.value
    const validateTag = refreshMenu && !!selectedTag.value
    if (validateTag) { await loadMenu(true); if (!menuConfirmed.value) return }
    if (!current() || visibilityTurn !== pageTurn || generation !== schoolContext.generation || id !== schoolContext.id || user !== session.user?.id) return
    const next = targetPage ?? (reset ? 1 : page.value + 1)
    const cachePage = defaultHomeFeed.value && next === 1
    const query = filterForPage(next)
    const key = queryKey()
    let stateVersion = postStateVersion()
    const followsVersion = followVersion(scope, id), refreshVersion = postRefreshVersion()
    request?.abort()
    const cancellation = createFileCancellation()
    request = cancellation
    ownRequest = cancellation
    const sameScope = () => visibilityTurn === pageTurn && generation === schoolContext.generation && id === schoolContext.id && user === session.user?.id && key === queryKey()
    const valid = () => current() && sameScope()
    const pending = (async () => {
      const bufferKey = prefetchKey(query)
      const borrowed = !reset && targetPage === undefined ? nextPage.take(bufferKey) : undefined
      if (borrowed) {
        releasePrefetch = borrowed.release
        const result = await borrowed.result
        const reusable = borrowed.current() && valid() && bufferKey === prefetchKey(query)
        borrowed.release()
        if (reusable && result.kind === 'ready') {
          stateVersion = result.value.stateVersion
          recordPerformance({ stage: 'feed_prefetch', outcome: borrowed.ready ? 'hit_ready' : 'hit_pending', durationMs: Date.now() - started })
          return result.value.response
        }
        if (reusable && result.kind === 'failed' && (displayDenied(result.error) || isContentHidden(result.error))) throw result.error
        if (!valid()) throw new Error('请求已取消')
        stateVersion = postStateVersion()
        if (refreshVersion !== postRefreshVersion() || (followingPage.value && followsVersion !== followVersion(scope, id))) {
          preferenceReload = true
          return undefined
        }
      }
      return communityApi.postSummaries(id, query, cancellation.signal)
    })()
    if (refreshMenu && !validateTag) void loadMenu()
    const response = await pending.catch((cause: unknown) => {
      if (valid() && (displayDenied(cause) || isContentHidden(cause))) {
        clearCandidate(); reconciling.value = false; firstPageItems = []
        if (defaultHomeFeed.value) clearHomeFeed()
        posts.value = []; loaded.value = false; more.value = false; silentEntry.value = false
      }
      throw cause
    })
    if (!response) return
    if (valid()) {
      if (refreshVersion !== postRefreshVersion() || (followingPage.value && followsVersion !== followVersion(scope, id))) { preferenceReload = true; return }
      const incoming = () => response.items.map(item => mergePostState(scope, feedSummary(item), stateVersion))
      const readable = (post: CommunityPost) => isListPostReadable(post, ownPostsPage.value, user)
      const items = () => {
        const changed = new Set(invalidatedPosts(scope, id).filter(item => item.contentVersion > stateVersion).map(item => item.id))
        return filterVisiblePosts(scope, id, incoming().filter(post => readable(post) && !changed.has(post.id)))
      }
      const redacted = new Map(response.items.flatMap(item => !isPersonallyHidden(item) && isCancelledAuthor(item.author_id, item.account_state) ? [[item.id, feedSummary(item)] as const] : []))
      for (const postId of redacted.keys()) forgetHomeFeedPost(id, postId)
      if (posts.value.some(post => redacted.has(post.id) && !isPersonallyHidden(post) && !isCancelledAuthor(post.author_id, post.account_state))) {
        commitRows(filterVisiblePosts(scope, id, posts.value.map(post => isPersonallyHidden(post) ? post : redacted.get(post.id) ?? post).filter(readable)), true)
      }
      const finish = (keepWindow = false) => {
        renderedQuery.value = key
        renderedScope.value = feedScope()
        if (reset) loadedRefreshVersion = refreshVersion
        loaded.value = true
        actions.loaded(response.items.map(item => item.id))
        if (!keepWindow) { page.value = next; more.value = !!response.page?.has_more }
        loadedFollowVersion = followsVersion
        if (next === 1) firstPageItems = items()
        if (cachePage && user) {
          const visibleIds = new Set(firstPageItems.map(post => post.id))
          writeHomeFeed(user, id, response.items.filter(item => visibleIds.has(item.id)), !!response.page?.has_more)
        }
        if (reset) dirty.forEach(item => acknowledgePost(scope, id, item.id, item.version))
      }
      const reusable = sameFeed.value
      const rememberWindow = reset && next === 1 && page.value > 1 && confirmedFeed.value && !reconciling.value &&
        loadedRefreshVersion === refreshVersion && (!followingPage.value || loadedFollowVersion === followsVersion) && !dirty.some(item => item.content)
      const first = next === 1 ? items() : undefined
      if (rememberWindow && first && sameRows(firstPageItems, first)) {
        finish(true)
      } else if (cachePage && posts.value.length && pageVisible.value && reusable) {
        const denied = new Set(incoming().filter(post => !readable(post) || isPersonallyHidden(post)).map(post => post.id))
        if (denied.size) {
          posts.value = posts.value.filter(post => !denied.has(post.id))
          denied.forEach(postId => forgetHomeFeedPost(id, postId))
        }
        if (page.value === 1 && first && sameRows(posts.value, first)) {
          finish()
          clearCandidate()
        } else {
          const viewportAtStart = !props.feedScrolled && !props.showBackTop && page.value === 1 && !dragging.value && !obscured.value
          const expires = Date.now() + 60_000
          candidate = { items, valid: () => sameScope() && pageVisible.value && postRefreshVersion() === refreshVersion && Date.now() < expires, finish }
          await applyCandidate(forceSchool, !forceSchool && (loaded.value || !viewportAtStart))
        }
      } else {
        commitRows(filterVisiblePosts(scope, id, mergePageWindow(reset ? [] : posts.value, reset ? 0 : page.value, first ?? items(), next).filter(readable)), reusable)
        finish()
        reconciling.value = false
      }
    }
  }, timeoutMs).finally(() => {
    releasePrefetch?.()
    ownRequest?.abort()
    if (forceSchool && defaultHomeFeed.value && posts.value.length && error.value && pageVisible.value) updateNotice.value = '重试更新'
    else if (quiet && error.value && showingCachedFeed.value && pageVisible.value) uni.showToast?.({ title: '帖子暂未更新', icon: 'none' })
    if (preferenceReload && pageVisible.value) void Promise.resolve().then(() => load(true, true, undefined, false, 15000, false, silent))
    recordPerformance({ stage: 'feed_load', durationMs: Date.now() - started, outcome: error.value ? 'error' : 'settled' })
  })
}
async function selectTag(tag: string) {
  if (busy.value || switching.value || !menuConfirmed.value || selectedTag.value === tag) return
  const turn = ++positioningTurn, visibilityTurn = pageTurn, scope = scopeKey()
  const previousTag = selectedTag.value
  selectedTag.value = tag
  await load()
  if (turn !== positioningTurn || visibilityTurn !== pageTurn || scope !== scopeKey()) return
  if (error.value || preparationError.value || !menuConfirmed.value) {
    selectedTag.value = previousTag && menu.value?.tags.some(item => item.name === previousTag) ? previousTag : ''
    return
  }
  void positionFeed()
}
function submitSearch() {
  if (busy.value || switching.value) return
  submittedSearch.value = search.value.trim()
  return load()
}
function clearFollowingSearch() {
  if (!followingPage.value || busy.value) return
  search.value = ''
  return submitSearch()
}
async function syncInvalidated(current: () => boolean) {
  const started = postStateVersion()
  const school = schoolContext.id
  const scope = `${scopeKey()}:${session.user?.id ?? ''}`
  const valid = () => current() && scope === `${scopeKey()}:${session.user?.id ?? ''}`
  const ids = new Set(posts.value.map(item => item.id))
  const dirty = invalidatedPosts(scope, school, ids)
  if (!dirty.length) return
  const results = await mapConcurrent(dirty, async item => {
    try { return { item, state: await communityApi.interactionState(school, item.id), cause: undefined } }
    catch (cause) { return { item, state: undefined, cause } }
  }, valid)
  if (!valid()) return
  const latest = new Map(invalidatedPosts(scope, school, ids).map(item => [item.id, item.version]))
  const changes = new Map<string, PostInteractionState | null>()
  const failures: unknown[] = []
  for (const { item, state, cause } of results) {
    if (latest.get(item.id) !== item.version) continue
    if (state) {
      const resolved = mergePostState(scope, state, started)
      const existing = posts.value.find(post => post.id === item.id)
      const readable = !!existing && isListPostReadable({ ...existing, ...resolved }, ownPostsPage.value, session.user?.id)
      const matches = readable && (mode.value !== 'collect' || resolved.collected) && (mode.value !== 'following' || resolved.author_followed)
      changes.set(item.id, matches ? resolved : null)
    } else if (isContentHidden(cause)) {
      markPostHidden(scope, school, item.id, true)
    } else if (cause && typeof cause === 'object' && 'status' in cause && cause.status === 404) {
      changes.set(item.id, null)
    } else { failures.push(cause); continue }
    acknowledgePost(scope, school, item.id, item.version)
  }
  commitRows(filterVisiblePosts(scope, school, posts.value).flatMap(item => {
    const change = changes.get(item.id)
    return change === null ? [] : [change && !isPersonallyHidden(item) ? { ...item, ...change } : item]
  }), true)
  if (failures.length) throw failures[0]
}
function detail(post: CommunityPost, comments = false) {
  if (isPersonallyHidden(post)) return
  navigate(`/pages/index/detail?school=${encodeURIComponent(schoolContext.id)}&id=${encodeURIComponent(post.id)}${comments ? '&intent=comments' : ''}`)
}
onUnmounted(() => { resetPrefetch(); stopInvalidation(); clearCandidate(); pageTurn++; menuTurn++; request?.abort(); menuRequest?.abort(); cancel?.(); actions.reset(); pageVisible.value = false; hotPosts.value?.hide() })
function show() {
  contentClock.start()
  if (showing) return showing
  const operation = (async () => {
    const turn = ++pageTurn, started = Date.now()
    silentEntry.value = confirmedFeed.value
    preparing.value = !confirmedFeed.value; preparationError.value = ''
    let schoolReady = false
    await run(async current => {
      schoolReady = await requireSchool()
      if (!current()) return
      if (!schoolReady) throw new Error('学校检查未完成，请重试')
    }, 15000)
    recordPerformance({ stage: 'feed_prepare', durationMs: Date.now() - started, outcome: error.value ? 'error' : 'settled' })
    if (turn !== pageTurn) return
    preparing.value = false
    if (error.value) return
    if (!schoolReady || !schoolContext.id) { preparationError.value = '学校检查未完成，请重试'; return }
    preparationError.value = ''
    const activeSchool = schoolContext.id, user = session.user?.id
    // Backend pin changes are not represented in local interaction invalidations.
    const returning = !pageVisible.value
    pageVisible.value = true
    uni.hideShareMenu?.({ hideShareItems: ['shareAppMessage', 'shareTimeline'] })

    const scope = `${scopeKey()}:${user ?? ''}`
    const dirty = invalidatedPosts(scope, activeSchool)
    if (returning && defaultHomeFeed.value && user) {
      const changed = new Set(dirty.filter(item => item.content).map(item => item.id))
      const readable = (post: CommunityPost) => post.school_id === activeSchool && !changed.has(post.id) && isListPostReadable(post)
      if (!posts.value.length) {
        const cached = readHomeFeed(user, activeSchool)
        if (cached?.items.length) {
          posts.value = cached.items.map(item => feedSummary({ ...item, can_interact: false, can_share: false }))
          renderedQuery.value = queryKey()
          renderedScope.value = feedScope()
          page.value = 1; more.value = cached.more
        }
      }
      const visible = filterVisiblePosts(scope, activeSchool, posts.value.filter(readable))
      if (visible.length !== posts.value.length) posts.value = visible
    }
    const ids = new Set(posts.value.map(post => post.id))
    const queryChanged = loadedRefreshVersion !== postRefreshVersion() || (followingPage.value && loadedFollowVersion !== followVersion(scope, activeSchool)) || dirty.some(item => item.content || (mode.value === 'following' && item.authorId) || (mode.value === 'collect' && !ids.has(item.id)))
    await (posts.value.length && !queryChanged && !returning
      ? run(syncInvalidated, Math.max(1, 15000 - (Date.now() - started)))
      : load(true, true, undefined, true, Math.max(1, 15000 - (Date.now() - started)), false, returning && defaultHomeFeed.value && posts.value.length > 0))
    if (turn !== pageTurn || activeSchool !== schoolContext.id || error.value) return
    await nextTick()
    if (turn !== pageTurn || activeSchool !== schoolContext.id) return
    if (!error.value && activeSchool === schoolContext.id) recordPage('feed_open', activeSchool)
  })()
  showing = operation
  void operation.finally(() => {
    if (showing === operation) showing = undefined
  }).catch(() => {})
  return operation
}
defineExpose({
  share: actions.share,
  scroll,
  hide: () => { resetPrefetch(); clearCandidate(); dragging.value = false; contentClock.stop(); pageTurn++; menuTurn++; menuConfirmed.value = false; request?.abort(); menuRequest?.abort(); cancel?.(); preparing.value = false; showing = undefined; pageVisible.value = false; phone.value?.close(); hotPosts.value?.hide(); operations.value?.hide() },
  show,
  refresh: async () => {
    if (switching.value) return
    clearCandidate()
    menuTurn++; menuRequest?.abort(); request?.abort(); cancel?.()
    const turn = ++pageTurn, wasVisible = pageVisible.value
    await load(true, true, undefined, false, 15000, true)
    if (turn !== pageTurn || error.value) return
    pageVisible.value = true
    if (!wasVisible) return
    for (const child of [hotPosts, operations]) void Promise.resolve().then(() => child.value?.refresh()).catch(() => {})
  },
  loadMore: () => {
    if (more.value && !switching.value && !reconciling.value && loaded.value) return load(false)
  },
})
</script>
<template>
  <PhoneBindingPanel ref="phone" />
  <view class="page compact-page feed-page" :class="{ 'following-feed': followingPage }" @touchmove="touchFeed" @touchend="dragging = false" @touchcancel="dragging = false">
    <HomeOperations v-if="homePage && !searchPage" ref="operations" :popup-ready="popupReady" />
    <text v-if="session.user?.bound_school_id && schoolContext.loaded && !schoolContext.school">
      学校暂不可用，请联系管理员
    </text>
    <HotPosts v-if="homePage" ref="hotPosts" :active="hotPostsActive" :eligible="hotPostsEligible" />
    <text v-if="personalPostsPage" class="muted">{{ ownPostsPage ? '仅展示本人在本校的发布' : '仅展示本人在本校收藏的帖子' }}</text>
    <view v-if="discoveryPage && menu && (menu.settings.latest_visible || menu.tags.length)" :class="{ 'home-filter-dock': homePage }" :style="homePage ? { top: `${stickyTop ?? 0}px` } : undefined">
    <scroll-view scroll-x class="feed-filters" :show-scrollbar="false" :scroll-into-view="homePage ? selectedFilterAnchor : ''">
      <view class="filter-strip">
        <button class="filter-button lj-button--multiline" v-if="menu.settings.latest_visible" :id="homePage ? 'home-tag-latest' : undefined" size="mini" :disabled="busy || !menuConfirmed" :aria-pressed="!selectedTag" :class="{selected: !selectedTag}" @tap="selectTag('')">{{ menu.settings.latest_label }}</button>
        <button class="filter-button" v-for="tag in menu.tags" :key="tag.id" :id="homePage ? `home-tag-${tag.id}` : undefined" size="mini" :disabled="busy || !menuConfirmed" :aria-pressed="selectedTag === tag.name" :class="{selected: selectedTag === tag.name}" @tap="selectTag(tag.name)"><text v-if="tag.menu_status === 'hot'" class="hot-tag">热</text>{{ tag.name }}</button>
      </view>
    </scroll-view>
    </view>
    <SearchControls v-if="!homePage" v-model="search" :disabled="busy" :appearance="followingPage ? 'following' : 'default'"
      :placeholder="personalPostsPage ? (ownPostsPage ? '搜索我的帖子' : '搜索我的收藏') : (followingPage ? '搜索关注内容' : '搜索校园内容')"
      :show-clear="followingPage && !!(search || submittedSearch)" @submit="submitSearch" @clear="clearFollowingSearch">
      <template #search-icon><AppIcon name="search" :size="28" /></template>
      <template #suffix><button v-if="followingPage" class="following-people-link" aria-label="查看关注的人" hover-class="following-people-pressed" @tap="navigate('/pages/user/attentions')"><AppIcon name="person" :size="30" /><text>关注的人</text><AppIcon name="next" :size="24" /></button></template>
    </SearchControls>
    <text v-if="followingPage" class="following-section">{{ submittedSearch ? '搜索结果' : '关注更新' }}</text>
    <view v-if="defaultHomeFeed && pageVisible && !obscured && updateNotice" class="feed-update-row">
      <button class="feed-update lj-button--plain" hover-class="feed-update-pressed" :disabled="busy || switching || dragging" @tap.stop="requestUpdate">{{ updateLabel }}</button>
    </view>
    <view class="feed-list">
      <PageWindow :page="page" :busy="busy || switching || reconciling" :custom-position="homePage" :suppress-position="switching" @position="positionFeed" @previous="target => load(false, true, target)" />
      <PostCard v-for="id in postIds" :key="id" :feed-id="id" :show-tags="homePage" :school="schoolContext.id" :user-id="session.user?.id" :mine="mode === 'mine'" :busy="actions.pending.value.includes(id)" :uncertain="actions.unconfirmed.value.includes(id)" :error="actions.errors.value[id]" @open="detail" @comment="detail($event, true)" @like="actions.like" @retry="actions.retry" @more="actions.more($event, session.user?.id)" @restore="actions.restore" @open-author="openUserHome" />
    </view>
    <PageStatus :busy="!followingReady && !showingCachedFeed && (homePage ? busy && !preparing : busy || preparing)" :error="showingCachedFeed ? '' : error || preparationError" :empty="confirmedFeed && !followingPage && !posts.length" @retry="pageVisible ? load() : show()" />
    <view v-if="menuError && !showingCachedFeed" class="muted">分类暂未更新，不影响浏览帖子<button size="mini" :disabled="busy" @tap="retryMenu">重试分类</button></view>
    <view v-if="followingReady && (showingCachedFeed || (!error && !preparationError)) && !posts.length" class="following-empty">
      <template v-if="submittedSearch">
        <text>没有匹配的关注内容</text>
        <button class="following-empty-action" @tap="clearFollowingSearch">清除搜索</button>
      </template>
      <template v-else>
        <text>暂无关注内容，可去首页发现感兴趣的人</text>
        <button class="following-empty-action" @tap="navigate('/pages/tabs/home')">去首页看看</button>
      </template>
    </view>
    <button class="lj-button--multiline" v-if="more && loaded" :disabled="busy || switching || reconciling" @tap="load(false)">{{ page % 3 === 0 ? '下一组' : '加载更多' }}</button>
    <view v-if="prefetchEnabled && more && loaded" class="feed-prefetch-tail" aria-hidden="true" />
    <button v-if="homePage && pageVisible && showBackTop && !obscured" class="home-back-top lj-button--plain" aria-label="回到顶部" :disabled="returningTop" @tap.stop="backTop"><view class="home-back-top-arrow" aria-hidden="true" /></button>
  </view>
</template>
<style scoped>
.feed-prefetch-tail { height: 1px; }
.following-feed { background: #f6f5f9; }
.following-section { display: flex; align-items: center; gap: 12rpx; padding: 8rpx 4rpx; color: #4b5263; font-size: var(--linjian-font-meta); font-weight: 700; }
.following-section::before { content: ''; width: 12rpx; height: 12rpx; border-radius: 50%; background: var(--primary); }
.following-people-link { position: relative; display: flex; align-items: center; flex: 0 0 auto; gap: 6rpx; min-height: 44px; min-width: 44px; max-width: 100%; margin: 0; padding: 0 16rpx; border: 0; border-radius: 24rpx; background: #f4f3f7; color: #273043; font-size: 14px; font-weight: 700; line-height: 1.5; white-space: nowrap; }
.following-people-link::before { content: ''; position: absolute; inset: 0; border-radius: inherit; background: var(--primary); opacity: .08; pointer-events: none; }
.following-people-link::after { border: 0; }
.following-people-pressed { opacity: .6; }
.following-empty-action { min-height: 44px; margin: 0; border: 0; background: transparent; color: var(--primary); font-size: 14px; }
.following-empty-action::after { border: 0; }
.following-empty { display: flex; flex-direction: column; align-items: center; gap: 16rpx; padding: 32rpx var(--linjian-space-card); background: #fff; border-radius: var(--linjian-radius-card); text-align: center; color: var(--linjian-color-muted, #6b7280); }
.feed-list { display: flex; flex-direction: column; gap: var(--linjian-space-list); margin-top: 12rpx; }
.feed-update-row { margin-top: var(--linjian-space-list); background: #edf2ee; border-bottom: 1px solid #dce7df; }
.feed-update.lj-button--plain { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 44px; margin: 0; padding: 6px 12px; color: #4f685b; font-size: 14px; font-weight: 500; line-height: 1.5; }
.feed-update.lj-button--plain[disabled] { color: #576b61; }
.feed-update.lj-button--plain.feed-update-pressed { background: #e2ebe4; }
.feed-update::after { border: 0; }
.feed-filters { width: 100%; }
.home-filter-dock { position: sticky; z-index: 15; margin: 0 calc(0px - var(--linjian-space-page)); padding: 0 var(--linjian-space-page); background: #fff; border-bottom: 1px solid #e5ebf3; box-shadow: 0 3px 6px rgba(36, 60, 92, .04); }
.home-filter-dock .filter-strip { gap: 6px; padding: 4px 0; }
.home-filter-dock .filter-button { min-height: 44px; border: 0; border-radius: 999px; background: transparent; box-shadow: none; color: #40574d; font-size: 13px; }
.home-filter-dock .filter-button::after { border: 0; }
.home-filter-dock .filter-button.selected { color: #164c3b; background: #dceee3; font-weight: 750; box-shadow: inset 0 0 0 1px #b9d6c5; }
.home-back-top { --back-top-size: 48px; position: fixed; right: calc(16px + env(safe-area-inset-right, 0px)); bottom: calc(12px + var(--linjian-nav-total, 64px)); z-index: 16; display: flex; align-items: center; justify-content: center; width: var(--back-top-size); height: var(--back-top-size); min-width: var(--back-top-size); min-height: var(--back-top-size); padding: 0; margin: 0; border-radius: 50%; border: 1px solid rgba(255, 255, 255, .65); background: var(--primary); color: #fff; box-shadow: 0 5px 18px rgba(36, 60, 92, .2); }
.home-back-top::after { border: 0; }
.home-back-top-arrow { position: relative; width: 18px; height: 22px; border-top: 2px solid currentColor; }
.home-back-top-arrow::before { content: ''; position: absolute; top: 6px; left: 3px; width: 10px; height: 10px; border-top: 2px solid currentColor; border-left: 2px solid currentColor; transform: rotate(45deg); }
.home-back-top-arrow::after { content: ''; position: absolute; top: 5px; left: 8px; height: 16px; border-left: 2px solid currentColor; }
.filter-strip { display: flex; flex-wrap: nowrap; align-items: center; gap: 8px; padding: 8px 0; }
.filter-strip .filter-button { flex-shrink: 0; min-height: var(--linjian-button-height); margin: 0; padding: 0 10px; display: flex; align-items: center; font-size: 14px; line-height: 20px; white-space: nowrap; }
.hot-tag { margin-right: 8rpx; color: #b45309; font-size: var(--linjian-font-caption); }
</style>
