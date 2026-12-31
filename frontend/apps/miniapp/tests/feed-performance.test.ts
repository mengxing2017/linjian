import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineComponent, h, inject, nextTick, reactive, ref, type ComputedRef } from 'vue'
import { isContentHidden } from '../src/features/community/api/contract'
import * as pageWindow from '../src/shared/page-window'
import * as fileCache from '../src/shared/file-cache'
import * as concurrency from '../src/shared/concurrency'
import * as postStatus from '../src/features/community/post-status'
import * as feedCopy from '../src/features/community/post-feed-card'
import * as homeFeedCache from '../src/features/community/home-feed-cache'
import * as invalidations from '../src/features/community/post-invalidations'
import * as actions from '../src/features/community/use-post-list-actions'
import { isCancelledAuthor } from '../src/features/community/user-home-navigation'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('uses component-safe class selectors in feed component styles', () => {
  const source = readFileSync(new URL('../src/features/community/Feed.vue', import.meta.url), 'utf8')
  const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
  expect(styles).not.toMatch(/(?:^|[,{\s])(?:button|text|view|image|navigator|swiper|swiper-item|scroll-view)(?:$|[\s.#:\[])/m)
})

const personalViews = [
  { initial: 'mine', title: '我的发布', mine: true, kind: undefined, placeholder: '搜索我的帖子' },
  { initial: 'collect', title: '我的收藏', mine: false, kind: 'collect', placeholder: '搜索我的收藏' },
] as const

function setup(schoolContext = reactive({ id: 'school', generation: 0, school: { id: 'school', name: '学校' } as { id: string; name: string } | undefined, loaded: true }), props: Record<string, unknown> = { homePage: true }) {
  const storage = new Map<string, unknown>()
  const operationsShow = vi.fn()
  const hotPostsShow = vi.fn()
  const obscured = ref(false)
  const blank = defineComponent({ setup: (_, { expose }) => {
    expose({ close: vi.fn() })
    return () => h('view')
  } })
  const hotPosts = defineComponent({ setup: (_, { expose }) => {
    expose({ show: hotPostsShow, hide: vi.fn(), refresh: vi.fn() })
    return () => h('view')
  } })
  const manual = vi.fn()
  let announceQrcode = (_available: boolean) => {}
  const operations = defineComponent({
    props: { popupReady: Boolean },
    emits: ['qrcodeAvailable'],
    setup: (props, { emit, expose }) => {
      announceQrcode = available => emit('qrcodeAvailable', available)
      expose({ show: operationsShow, hide: () => announceQrcode(false), refresh: vi.fn(), manual, obscured })
      return () => h('view', { 'data-popup-ready': props.popupReady })
    },
  })
  const card = defineComponent({ props: ['feedId', 'mine', 'showTags'], setup: props => {
    const feed = inject<ComputedRef<Map<string, { content: string }>>>('linjian:feed-posts')!
    return () => h('view', { class: 'test-card', 'data-mine': props.mine, 'data-show-tags': props.showTags, 'data-post': feed.value.get(props.feedId) }, feed.value.get(props.feedId)?.content)
  } })
  const requireSchool = vi.fn().mockResolvedValue(true)
  const posts = vi.fn(async (_school: string, query: { page: number }) => ({
    items: [{ id: `page-${query.page}`, school_id: _school, author_id: 'user', audit_status: 'approved', visibility: 'visible', title: '标题', excerpt: '长'.repeat(240) + '…', cover: null, image_previews: [], image_count: 0, tags: [] }],
    page: { has_more: true },
  }))
  const homeMenu = vi.fn().mockResolvedValue({ tags: [{ id: 'study', name: '学习交流' }], settings: { latest_visible: true, latest_label: '最新' } })
  const interactionState = vi.fn()
  const navigate = vi.fn()
  let observeTail: ((result: { intersectionRatio: number }) => void) | undefined
  const observer = { observe: vi.fn((_target, callback: typeof observeTail) => { observeTail = callback }), disconnect: vi.fn() }
  const createIntersectionObserver = vi.fn(() => ({ ...observer, relativeToViewport: () => observer }))
  vi.stubGlobal('uni', { createIntersectionObserver, pageScrollTo: vi.fn(), getStorageSync: (key: string) => storage.get(key), setStorageSync: (key: string, value: unknown) => storage.set(key, value), removeStorageSync: (key: string) => storage.delete(key) })
  const screen = component(new URL('../src/features/community/Feed.vue', import.meta.url), {
    './user-home-navigation': { openUserHome: vi.fn(), isCancelledAuthor },
    '../../shared/page-window': pageWindow,
    '../../shared/PageWindow.vue': { default: component(new URL('../src/shared/PageWindow.vue', import.meta.url), { './page-window': pageWindow }) },
    './post-feed-card': feedCopy,
    './home-feed-cache': homeFeedCache,
    './post-status': postStatus,
    '../../shared/concurrency': concurrency,
    '../../shared/file-cache': fileCache,
    '../../shared/performance': { recordPerformance: vi.fn() },
    '../statistics/activity': { recordPage: vi.fn() },
    '../operations/HomeOperations.vue': { default: operations },
    './HotPosts.vue': { default: hotPosts },
    './use-hot-posts': { isHotPostsHome: () => true },
    './api': { isContentHidden, isPersonallyHidden: (post: { state?: string }) => post.state === 'personally_hidden', communityApi: { postSummaries: posts, interactionState }, homeMenuApi: { public: homeMenu } },
    './home-menu-display': { cachedHomeMenu: () => undefined, readHomeMenu: homeMenu },
    '../school-context/context': { requireSchool, schoolContext, scopeKey: () => 'scope' },
    './post-invalidations': invalidations,
    './use-post-list-actions': actions,
    '../miniapp-users/PhoneBindingPanel.vue': { default: blank },
    '../identity/session': { session: { user: { id: 'user', bound_school_id: 'school' } } },
    '../../shared/use-page': { navigate, handlePageError: (cause: unknown) => String(cause), usePage: () => {
      const busy = ref(false), error = ref(''); let generation = 0
      return { busy, error, cancel: () => { generation++; busy.value = false }, run: async (action: (current: () => boolean) => Promise<void>) => {
        if (busy.value) return
        const turn = ++generation; busy.value = true; error.value = ''
        try { await action(() => turn === generation) } catch (cause) { if (turn === generation) error.value = String(cause) }
        finally { if (turn === generation) busy.value = false }
      } }
    } },
    '../../shared/PageStatus.vue': { default: component(new URL('../src/shared/PageStatus.vue', import.meta.url)) },
    '../../shared/AppIcon.vue': { default: blank },
    './post-presentation/post-card/PostCard.vue': { default: card },
  })
  invalidations.clearPostInvalidations()
  const mounted = mount(screen, props)
  const tail = (visible = true) => observeTail?.({ intersectionRatio: visible ? 1 : 0 })
  const userScroll = (top: number) => {
    const feed = findAll(mounted.root, node => typeof node.props.onTouchmove === 'function')[0]
    ;(feed.props.onTouchmove as () => void)()
    mounted.exposed.value.scroll(top)
    ;(feed.props.onTouchend as () => void)()
  }
  return { mounted, requireSchool, posts, homeMenu, interactionState, operationsShow, hotPostsShow, manual, announceQrcode, navigate, obscured, tail, userScroll, createIntersectionObserver }
}

const feedCacheKey = 'linjian:miniapp:home-feed:v1'
const cachedPost = { id: 'cached', school_id: 'school', title: '标题', excerpt: '缓存帖子', audit_status: 'approved', visibility: 'visible', audience: 'public', tags: [], image_previews: [] }

it.each([{ homePage: true }, { initial: 'following', lockedMode: true }])('requires an actual downward gesture and reuses the sole in-flight next page: %j', async props => {
  const { mounted, posts, tail, userScroll } = setup(undefined, props)
  const response = posts.getMockImplementation()!
  let complete!: (result: Awaited<ReturnType<typeof posts>>) => void
  await mounted.exposed.value.show(); await nextTick()
  posts.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  tail()
  mounted.exposed.value.scroll(150)
  await nextTick()
  expect(posts).toHaveBeenCalledTimes(1)
  tail(false)
  userScroll(200)
  await nextTick()
  expect(posts).toHaveBeenCalledTimes(1)
  tail(); tail()
  await nextTick()
  expect(posts).toHaveBeenCalledTimes(2)
  const cards = () => findAll(mounted.root, node => node.props.class === 'test-card')
  expect(cards()).toHaveLength(1)
  const loading = mounted.exposed.value.loadMore()
  await nextTick()
  expect(posts).toHaveBeenCalledTimes(2)
  complete(await response('school', { page: 2 }))
  await loading; await nextTick()
  tail(); await nextTick()
  expect(cards()).toHaveLength(2)
  expect(posts).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('leaves personal lists and terminal pages on demand', async () => {
  const personal = setup(undefined, { initial: 'mine', lockedMode: true })
  await personal.mounted.exposed.value.show(); await nextTick()
  personal.userScroll(250)
  personal.tail()
  expect(personal.createIntersectionObserver).not.toHaveBeenCalled()
  expect(personal.posts).toHaveBeenCalledOnce()
  personal.mounted.unmount()

  const terminal = setup()
  const response = await terminal.posts.getMockImplementation()!('school', { page: 1 })
  terminal.posts.mockResolvedValueOnce({ ...response, page: { has_more: false } })
  await terminal.mounted.exposed.value.show(); await nextTick()
  terminal.userScroll(250)
  terminal.tail()
  expect(terminal.createIntersectionObserver).not.toHaveBeenCalled()
  expect(terminal.posts).toHaveBeenCalledOnce()
  terminal.mounted.unmount()
})

it('keeps a failed prefetch silent and retries through the formal next-page action', async () => {
  const { mounted, posts, tail, userScroll } = setup()
  await mounted.exposed.value.show(); await nextTick()
  posts.mockRejectedValueOnce(new Error('背景请求失败'))
  userScroll(250)
  tail(); await nextTick()
  expect(posts).toHaveBeenCalledTimes(2)
  expect(text(mounted.root)).not.toContain('背景请求失败')
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(posts.mock.calls.map(([, query]) => query.page)).toEqual([1, 2, 2])
  expect(findAll(mounted.root, node => node.props.class === 'test-card')).toHaveLength(2)
  mounted.unmount()
})

it('discards a stale prefetch after a content change and ignores its late response', async () => {
  const { mounted, posts, tail, userScroll } = setup()
  let complete!: (result: Awaited<ReturnType<typeof posts>>) => void
  await mounted.exposed.value.show(); await nextTick()
  posts.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  tail()
  userScroll(250); await nextTick()
  const signal = (posts.mock.calls[1] as unknown[])[2]
  invalidations.invalidatePost('scope:user', 'school', 'removed', true)
  expect(signal).toMatchObject({ aborted: true })
  await mounted.exposed.value.loadMore(); await nextTick()
  complete({ items: [{ ...cachedPost, id: 'removed', author_id: 'user', cover: null, image_count: 0, excerpt: '已撤下帖子' }], page: { has_more: true } })
  await nextTick()
  expect(text(mounted.root)).not.toContain('已撤下帖子')
  expect(posts.mock.calls.map(([, query]) => query.page)).toEqual([1, 2, 2])
  mounted.unmount()
})

it('does not retry a prefetched access denial as a new request on navigation', async () => {
  const { mounted, posts, tail, userScroll } = setup()
  await mounted.exposed.value.show(); await nextTick()
  posts.mockRejectedValueOnce(Object.assign(new Error('学校资料不可查看'), { status: 403 }))
  tail()
  userScroll(250); await nextTick()
  expect(text(mounted.root)).not.toContain('学校资料不可查看')
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(posts.mock.calls.map(([, query]) => query.page)).toEqual([1, 2])
  expect(text(mounted.root)).toContain('学校资料不可查看')
  expect(findAll(mounted.root, node => node.props.class === 'test-card')).toHaveLength(0)
  mounted.unmount()
})

it.each([{ homePage: true }, { initial: 'following', lockedMode: true }])('preserves the rendered window and row references on an equal warm refresh: %j', async props => {
  const { mounted, posts } = setup(undefined, props)
  const cards = () => findAll(mounted.root, node => node.props.class === 'test-card')
  await mounted.exposed.value.show(); await nextTick()
  await mounted.exposed.value.loadMore(); await nextTick()
  const original = cards().map(node => node.props['data-post'])
  expect(original).toHaveLength(2)
  mounted.exposed.value.hide()
  await mounted.exposed.value.show(); await nextTick()
  expect(posts).toHaveBeenCalledTimes(3)
  expect(cards()).toHaveLength(2)
  expect(cards().every((node, index) => node.props['data-post'] === original[index])).toBe(true)
  await mounted.exposed.value.refresh(); await nextTick()
  expect(cards()).toHaveLength(2)
  expect(cards().every((node, index) => node.props['data-post'] === original[index])).toBe(true)
  expect(uni.pageScrollTo).not.toHaveBeenCalled()
  mounted.unmount()
})

it('renders the cached home feed before a silent refresh and persists the fresh first page', async () => {
  const state = setup()
  uni.setStorageSync(feedCacheKey, { user: 'user', school: 'school', savedAt: Date.now(), more: true, items: [cachedPost] })
  let finish!: (value: Awaited<ReturnType<typeof state.posts>>) => void
  state.posts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const opening = state.mounted.exposed.value.show()
  await vi.waitFor(() => expect(text(state.mounted.root)).toContain('缓存帖子'))
  expect(text(state.mounted.root)).not.toContain('正在加载')
  expect(findAll(state.mounted.root, node => 'data-popup-ready' in node.props)[0].props['data-popup-ready']).toBe(false)
  finish({ items: [{ ...cachedPost, id: 'fresh', excerpt: '最新帖子', author_id: 'user', cover: null, image_count: 0 }], page: { has_more: false } })
  await opening; await nextTick()
  expect(text(state.mounted.root)).toContain('最新帖子')
  expect(text(state.mounted.root)).not.toContain('缓存帖子')
  expect(homeFeedCache.readHomeFeed('user', 'school')?.items[0].id).toBe('fresh')
  state.mounted.unmount()
})

it('replaces stale author data immediately when a silent refresh confirms cancellation', async () => {
  const state = setup(undefined, { homePage: true, feedScrolled: true })
  const old = { ...cachedPost, author_id: 'original-author', author_name: '旧昵称', cover: null, image_count: 0 }
  uni.setStorageSync(feedCacheKey, { user: 'user', school: 'school', savedAt: Date.now(), more: false, items: [old] })
  let finish!: (value: unknown) => void
  state.posts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }) as ReturnType<typeof state.posts>)
  const opening = state.mounted.exposed.value.show()
  await vi.waitFor(() => expect(text(state.mounted.root)).toContain('缓存帖子'))
  finish({ items: [{ ...old, author_id: null, account_state: 'cancelled', author_name: '账号已注销' }], page: { has_more: false } })
  await opening; await nextTick()
  expect(text(state.mounted.root)).toContain('缓存帖子')
  const [card] = findAll(state.mounted.root, node => node.props.class === 'test-card')
  expect(card.props['data-post']).toMatchObject({ author_id: null, account_state: 'cancelled', author_name: '账号已注销' })
  expect(homeFeedCache.readHomeFeed('user', 'school')?.items.some(item => item.author_id === 'original-author')).toBe(false)
  state.mounted.unmount()
})

it('keeps cached posts on a silent failure and allows a manual refresh', async () => {
  const state = setup()
  uni.setStorageSync(feedCacheKey, { user: 'user', school: 'school', savedAt: Date.now(), more: false, items: [cachedPost] })
  state.posts.mockRejectedValueOnce(new Error('断网'))
  await state.mounted.exposed.value.show(); await nextTick()
  expect(text(state.mounted.root)).toContain('缓存帖子')
  expect(text(state.mounted.root)).not.toContain('断网')
  await state.mounted.exposed.value.refresh(); await nextTick()
  expect(state.posts).toHaveBeenCalledTimes(2)
  expect(text(state.mounted.root)).not.toContain('缓存帖子')
  state.mounted.unmount()
})

it('does not retain cached posts when the server denies access', async () => {
  const state = setup()
  uni.setStorageSync(feedCacheKey, { user: 'user', school: 'school', savedAt: Date.now(), more: false, items: [cachedPost] })
  state.posts.mockRejectedValueOnce(Object.assign(new Error('无权访问'), { status: 403 }))
  await state.mounted.exposed.value.show(); await nextTick()
  expect(text(state.mounted.root)).not.toContain('缓存帖子')
  expect(text(state.mounted.root)).toContain('无权访问')
  expect(homeFeedCache.readHomeFeed('user', 'school')).toBeUndefined()
  state.mounted.unmount()
})

it('rejects expired or foreign cache and removes locally hidden posts from the saved page', () => {
  const state = setup()
  const snapshot = { user: 'user', school: 'school', savedAt: Date.now(), more: false, items: [cachedPost, { ...cachedPost, id: 'private', audience: 'author_only' }] }
  uni.setStorageSync(feedCacheKey, { ...snapshot, savedAt: Date.now() - 16 * 60 * 1000 })
  expect(homeFeedCache.readHomeFeed('user', 'school')).toBeUndefined()
  uni.setStorageSync(feedCacheKey, snapshot)
  expect(homeFeedCache.readHomeFeed('other-user', 'school')).toBeUndefined()
  expect(homeFeedCache.readHomeFeed('user', 'other-school')).toBeUndefined()
  expect(homeFeedCache.readHomeFeed('user', 'school')?.items.map(item => item.id)).toEqual(['cached'])
  invalidations.markPostHidden('scope:user', 'school', 'cached', true)
  expect(homeFeedCache.readHomeFeed('user', 'school')?.items).toEqual([])
  state.mounted.unmount()
})

function positionQuery() {
  const callbacks: ((results: unknown[]) => void)[] = []
  const query = { in: vi.fn(), select: vi.fn(), selectViewport: vi.fn(), boundingClientRect: vi.fn(), scrollOffset: vi.fn(), exec: vi.fn((callback: (results: unknown[]) => void) => callbacks.push(callback)) }
  for (const key of ['in', 'select', 'selectViewport', 'boundingClientRect', 'scrollOffset'] as const) query[key].mockReturnValue(query)
  Object.assign(uni, { createSelectorQuery: vi.fn(() => query) })
  return { query, callbacks, finish: () => callbacks.shift()?.([{ top: -100 }, { height: 60 }, { scrollTop: 1000 }]) }
}

it('allows homepage popups only after both the feed and its menu load successfully', async () => {
  const state = setup()
  const ready = () => findAll(state.mounted.root, node => 'data-popup-ready' in node.props)[0].props['data-popup-ready']
  let finishMenu!: (menu: unknown) => void
  state.homeMenu.mockReturnValueOnce(new Promise(resolve => { finishMenu = resolve }))
  await state.mounted.exposed.value.show(); await nextTick()
  expect(ready()).toBe(false)
  finishMenu({ tags: [], settings: { latest_visible: true, latest_label: '最新' } })
  await vi.waitFor(() => expect(ready()).toBe(true))
  state.posts.mockRejectedValueOnce(new Error('加载失败'))
  await state.mounted.exposed.value.refresh(); await nextTick()
  expect(ready()).toBe(false)
  state.mounted.exposed.value.hide(); await nextTick()
  expect(ready()).toBe(false)
  state.mounted.unmount()
})

it('keeps one stable filter row, enables home tags and hides the back button beneath overlays', async () => {
  const state = setup(undefined, { homePage: true, stickyTop: 93, showBackTop: true })
  await state.mounted.exposed.value.show(); await nextTick()
  const dock = () => findAll(state.mounted.root, node => String(node.props.class).includes('home-filter-dock'))
  const back = () => findAll(state.mounted.root, node => node.props['aria-label'] === '回到顶部')
  expect(dock()).toHaveLength(1)
  expect(dock()[0].props.style).toEqual({ top: '93px' })
  expect(findAll(state.mounted.root, node => node.props.class === 'test-card')[0].props['data-show-tags']).toBe(true)
  const original = dock()[0]
  state.mounted.props.showBackTop = false; await nextTick()
  state.mounted.props.showBackTop = true; await nextTick()
  expect(dock()[0]).toBe(original)
  expect(state.posts).toHaveBeenCalledOnce()
  expect(state.homeMenu).toHaveBeenCalledOnce()
  expect(back()).toHaveLength(1)
  state.obscured.value = true; await nextTick()
  expect(back()).toHaveLength(0)
  state.obscured.value = false; await nextTick()
  expect(back()).toHaveLength(1)
  state.mounted.exposed.value.hide(); await nextTick()
  expect(back()).toHaveLength(0)
  state.mounted.unmount()
})

it('positions successful tag changes below both fixed rows without rebuilding the menu', async () => {
  const state = setup(undefined, { homePage: true, stickyTop: 93 })
  await state.mounted.exposed.value.show(); await nextTick()
  const position = positionQuery()
  const strip = () => findAll(state.mounted.root, node => node.props.class === 'filter-strip')[0]
  const original = strip()
  tap(findAll(original, node => node.type === 'button')[1])
  await vi.waitFor(() => expect(position.query.exec).toHaveBeenCalledOnce())
  position.finish()
  expect(uni.pageScrollTo).toHaveBeenCalledWith({ scrollTop: 747, duration: 0 })
  expect(strip()).toBe(original)
  expect(state.posts).toHaveBeenCalledTimes(2)
  expect(state.posts).toHaveBeenLastCalledWith('school', expect.objectContaining({ tag: '学习交流' }), expect.anything())
  expect(findAll(original, node => node.props['aria-pressed'] === true).map(text)).toEqual(['学习交流'])
  state.posts.mockRejectedValueOnce(new Error('加载失败'))
  tap(findAll(original, node => node.type === 'button')[0])
  await vi.waitFor(() => expect(text(state.mounted.root)).toContain('加载失败'))
  expect(position.query.exec).toHaveBeenCalledOnce()
  expect(findAll(original, node => node.props['aria-pressed'] === true).map(text)).toEqual(['学习交流'])
  state.mounted.unmount()
})

it('cancels late list positioning when the user explicitly returns to the top', async () => {
  const backTop = vi.fn()
  const state = setup(undefined, { homePage: true, showBackTop: true, onBackTop: backTop })
  await state.mounted.exposed.value.show()
  const position = positionQuery()
  const filter = findAll(state.mounted.root, node => node.props.class === 'filter-strip')[0]
  tap(findAll(filter, node => node.type === 'button')[1])
  await vi.waitFor(() => expect(position.query.exec).toHaveBeenCalledOnce())
  tap(findAll(state.mounted.root, node => node.props['aria-label'] === '回到顶部')[0])
  position.finish()
  expect(backTop).toHaveBeenCalledOnce()
  expect(uni.pageScrollTo).not.toHaveBeenCalled()
  state.mounted.unmount()
})

it('positions a new page window at the list instead of the absolute top and ignores hidden measurements', async () => {
  const state = setup(undefined, { homePage: true, stickyTop: 68 })
  await state.mounted.exposed.value.show()
  const position = positionQuery()
  await state.mounted.exposed.value.loadMore()
  await state.mounted.exposed.value.loadMore()
  await state.mounted.exposed.value.loadMore()
  await vi.waitFor(() => expect(position.query.exec).toHaveBeenCalledOnce())
  position.finish()
  expect(uni.pageScrollTo).toHaveBeenCalledExactlyOnceWith({ scrollTop: 772, duration: 0 })
  await state.mounted.exposed.value.loadMore()
  await state.mounted.exposed.value.loadMore()
  await state.mounted.exposed.value.loadMore()
  await vi.waitFor(() => expect(position.query.exec).toHaveBeenCalledTimes(2))
  state.mounted.exposed.value.hide()
  position.finish()
  expect(uni.pageScrollTo).toHaveBeenCalledOnce()
  state.mounted.unmount()
})

it.each(['feed', 'following', 'collect', 'mine'] as const)('applies the %s reading scope on initial summaries, pagination and refreshed states', async initial => {
  const { mounted, posts, interactionState } = setup(undefined, { initial, lockedMode: true })
  const summary = (id: string, audit_status = 'approved', visibility = 'visible', author_id = 'user') => ({ id, author_id, audit_status, visibility, title: '', excerpt: id, cover: null, image_previews: [], image_count: 0 })
  posts.mockResolvedValueOnce({ items: [summary('approved'), summary('pending', 'pending'), summary('rejected', 'rejected'), summary('hidden', 'approved', 'hidden'), summary('deleted', 'approved', 'deleted'), summary('foreign', 'pending', 'visible', 'other')], page: { has_more: true } })
  await mounted.exposed.value.show(); await nextTick()
  const cards = () => findAll(mounted.root, node => node.props.class === 'test-card').map(text)
  expect(cards()).toEqual(initial === 'mine' ? ['approved', 'pending', 'rejected', 'hidden'] : ['approved'])
  posts.mockResolvedValueOnce({ items: [summary('late-rejected', 'rejected'), summary('next-approved')], page: { has_more: false } })
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(cards()).toContain('next-approved')
  expect(cards().includes('late-rejected')).toBe(initial === 'mine')
  invalidations.invalidatePost('scope:user', 'school', 'approved')
  interactionState.mockResolvedValue({ audit_status: 'rejected', visibility: 'visible', collected: true, author_followed: true })
  await mounted.exposed.value.show(); await nextTick()
  expect(cards().includes('approved')).toBe(initial === 'mine')
  mounted.unmount()
})

it('keeps pagination usable when every summary on the first page is nonpublic', async () => {
  const { mounted, posts } = setup()
  posts.mockResolvedValueOnce({ items: [{ id: 'pending', author_id: 'user', audit_status: 'pending', visibility: 'visible', title: '', excerpt: '', cover: null, image_previews: [], image_count: 0 }], page: { has_more: true } })
  await mounted.exposed.value.show(); await nextTick()
  expect(findAll(mounted.root, node => node.props.class === 'test-card')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.type === 'button' && text(node) === '加载更多')).toHaveLength(1)
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(findAll(mounted.root, node => node.props.class === 'test-card')).toHaveLength(1)
  mounted.unmount()
})

it('delegates contact entry rendering to home operations without duplicate feed buttons', async () => {
  const { mounted, announceQrcode } = setup()
  const entry = () => findAll(mounted.root, target => target.props['aria-label'] === '查看校内互助群二维码')
  expect(entry()).toHaveLength(0)
  announceQrcode(true); await nextTick()
  expect(entry()).toHaveLength(0)
  for (const label of ['发现', '关注', '收藏', '我的发布']) {
    expect(findAll(mounted.root, target => target.type === 'button' && text(target) === label)).toHaveLength(0)
  }
  mounted.exposed.value.hide(); await nextTick()
  expect(entry()).toHaveLength(0)
  mounted.unmount()
})

it('starts auxiliary regions independently of a slow list and ignores hidden-page completion', async () => {
  const { mounted, posts, operationsShow, hotPostsShow } = setup()
  let finish!: (value: Awaited<ReturnType<typeof posts>>) => void
  posts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const showing = mounted.exposed.value.show()
  await vi.waitFor(() => {
    expect(posts).toHaveBeenCalledOnce()
    expect(operationsShow).toHaveBeenCalledOnce()
    expect(hotPostsShow).toHaveBeenCalledOnce()
  })
  mounted.exposed.value.hide()
  finish({ items: [], page: { has_more: false } })
  await showing
  expect(operationsShow).toHaveBeenCalledOnce()
  expect(hotPostsShow).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('keeps auxiliary regions available when the main list fails', async () => {
  const { mounted, posts, operationsShow, hotPostsShow } = setup()
  posts.mockRejectedValueOnce(new Error('帖子暂不可用'))
  await mounted.exposed.value.show(); await nextTick()
  expect(text(mounted.root)).toContain('帖子暂不可用')
  expect(operationsShow).toHaveBeenCalledOnce()
  expect(hotPostsShow).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('shares the clicked loaded post without fetching per-post interaction state', async () => {
  const { mounted, posts, interactionState } = setup()
  posts.mockResolvedValueOnce({ items: [{ id: 'one', school_id: 'school', title: '标题', excerpt: '摘要', cover: null, image_previews: [], image_count: 0, can_share: true, audit_status: 'approved', visibility: 'visible' }], page: { has_more: false } })
  await mounted.exposed.value.show()
  const event = { from: 'button', target: { dataset: { postId: 'one', school: 'school' } } }
  expect(mounted.exposed.value.share(event).path).toContain('id=one')
  expect(posts).toHaveBeenCalledOnce()
  expect(interactionState).not.toHaveBeenCalled()
  expect(mounted.exposed.value.share({ from: 'menu' }).path).toBe('/pages/tabs/home')
  mounted.exposed.value.hide()
  expect(mounted.exposed.value.share(event).path).toBe('/pages/tabs/home')
  mounted.unmount()
})

it('limits feed models and mounted cards, and avoids a duplicate school read during initial show', async () => {
  const { mounted, requireSchool, posts } = setup()
  await mounted.exposed.value.show(); await nextTick()
  expect(requireSchool).toHaveBeenCalledOnce()
  const cards = () => findAll(mounted.root, target => target.props.class === 'test-card')
  expect(text(cards()[0])).toHaveLength(241)
  await mounted.exposed.value.loadMore()
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(cards()).toHaveLength(3)
  await mounted.exposed.value.loadMore(); await nextTick()
  expect(cards()).toHaveLength(1)
  expect(posts).toHaveBeenLastCalledWith('school', expect.objectContaining({ page: 4 }), expect.any(Object))
  mounted.unmount()
})

it('renders summaries without waiting for the menu and starts the list first', async () => {
  const { mounted, posts, homeMenu } = setup()
  let finish!: (value: unknown) => void
  homeMenu.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await mounted.exposed.value.show()
  await nextTick()
  expect(posts.mock.invocationCallOrder[0]).toBeLessThan(homeMenu.mock.invocationCallOrder[0])
  expect(posts).toHaveBeenCalledWith('school', expect.objectContaining({ pageSize: 10 }), expect.any(Object))
  expect(findAll(mounted.root, target => target.props.class === 'test-card')).toHaveLength(1)
  finish({ tags: [], settings: { latest_visible: true, latest_label: '最新' } })
  await nextTick()
  mounted.unmount()
})

it('keeps the default feed readable when the menu fails', async () => {
  const { mounted, homeMenu } = setup()
  homeMenu.mockRejectedValueOnce(new Error('分类不可用'))
  await mounted.exposed.value.show()
  await nextTick()
  expect(findAll(mounted.root, target => target.props.class === 'test-card')).toHaveLength(1)
  expect(text(mounted.root)).toContain('分类暂未更新，不影响浏览帖子')
  mounted.unmount()
})

it('aborts superseded and hidden menu reads and ignores their late data', async () => {
  const { mounted, homeMenu } = setup()
  let finish!: (value: unknown) => void
  homeMenu.mockReturnValue(new Promise(resolve => { finish = resolve }))
  await mounted.exposed.value.show()
  const first = homeMenu.mock.calls[0][1]
  expect(first.aborted).toBe(false)
  await mounted.exposed.value.refresh()
  expect(first.aborted).toBe(true)
  const second = homeMenu.mock.calls[1][1]
  expect(second.aborted).toBe(false)
  mounted.exposed.value.hide()
  expect(second.aborted).toBe(true)
  finish({ tags: [{ name: '旧分类', menu_status: 'hot' }], settings: { latest_visible: true, latest_label: '最新' } })
  await nextTick()
  expect(text(mounted.root)).not.toContain('旧分类')
  mounted.unmount()
})

it('does not show school unavailability before the initial school response or while retrying', async () => {
  const schoolContext = reactive({ id: '', generation: 0, school: undefined as { id: string; name: string } | undefined, loaded: false })
  const { mounted } = setup(schoolContext)
  const unavailable = '学校暂不可用，请联系管理员'
  expect(text(mounted.root)).not.toContain(unavailable)
  schoolContext.loaded = true
  await nextTick()
  expect(text(mounted.root)).toContain(unavailable)
  schoolContext.loaded = false
  await nextTick()
  expect(text(mounted.root)).not.toContain(unavailable)
  schoolContext.school = { id: 'school', name: '学校' }
  schoolContext.id = 'school'
  schoolContext.loaded = true
  await nextTick()
  expect(text(mounted.root)).not.toContain(unavailable)
  mounted.unmount()
})

it('keeps following management and scoped search without a duplicate page heading', async () => {
  const { mounted, navigate, posts } = setup(undefined, { initial: 'following', lockedMode: true })
  await mounted.exposed.value.show(); await nextTick()
  expect(findAll(mounted.root, target => target.props.class === 'heading')).toHaveLength(0)
  const manage = findAll(mounted.root, target => target.type === 'button' && target.props['aria-label'] === '查看关注的人')
  expect(manage).toHaveLength(1)
  expect(text(mounted.root)).not.toContain('管理关注')
  expect(String(manage[0].parent?.props.class)).toContain('search-control-inline')
  expect(String(manage[0].parent?.props.class)).toContain('search-control-following')
  expect(text(mounted.root)).toContain('关注更新')
  expect(text(mounted.root)).not.toContain('最新在前')
  tap(manage[0])
  expect(navigate).toHaveBeenCalledWith('/pages/user/attentions')
  expect(findAll(mounted.root, target => target.props.placeholder === '搜索关注内容')).toHaveLength(1)
  expect(posts.mock.calls[0][1]).toMatchObject({ kind: 'following' })
  mounted.unmount()
})

it.each(personalViews)('keeps $title scoped without unrelated entry points or home-menu requests', async ({ initial, title, mine, kind }) => {
  const { mounted, posts, homeMenu } = setup(undefined, { initial, searchPage: true, lockedMode: true })
  homeMenu.mockRejectedValue(new Error('首页配置不可用'))
  await mounted.exposed.value.show()
  await nextTick()
  expect(findAll(mounted.root, target => target.props.class === 'heading' && text(target) === title)).toHaveLength(0)
  for (const entry of ['发现', '关注', '最新', '校园社区']) {
    expect(text(mounted.root)).not.toContain(entry)
  }
  expect(findAll(mounted.root, target => target.type === 'input')).toHaveLength(1)
  expect(findAll(mounted.root, target => target.type === 'scroll-view')).toHaveLength(0)
  const cards = findAll(mounted.root, target => target.props.class === 'test-card')
  expect(cards).toHaveLength(1)
  expect(cards[0].props['data-mine']).toBe(mine)
  await mounted.exposed.value.loadMore()
  await mounted.exposed.value.refresh()
  expect(posts.mock.calls.map(([, query]) => query)).toEqual([
    expect.objectContaining({ page: 1, mine, kind, tag: '', search: '' }),
    expect.objectContaining({ page: 2, mine, kind, tag: '', search: '' }),
    expect.objectContaining({ page: 1, mine, kind, tag: '', search: '' }),
  ])
  expect(homeMenu).not.toHaveBeenCalled()
  mounted.unmount()
})

it.each(personalViews)('keeps search available on an empty $title page without discovery entry points', async ({ initial, title }) => {
  const { mounted, posts, homeMenu } = setup(undefined, { initial, searchPage: true, lockedMode: true })
  posts.mockResolvedValue({ items: [], page: { has_more: false } })
  await mounted.exposed.value.show()
  await nextTick()
  expect(findAll(mounted.root, target => target.props.class === 'heading' && text(target) === title)).toHaveLength(0)
  expect(text(mounted.root)).toContain('仅展示本人在本校')
  expect(findAll(mounted.root, target => target.type === 'input')).toHaveLength(1)
  expect(findAll(mounted.root, target => target.type === 'button')).toHaveLength(1)
  expect(findAll(mounted.root, target => target.type === 'scroll-view')).toHaveLength(0)
  expect(homeMenu).not.toHaveBeenCalled()
  mounted.unmount()
})

it.each(personalViews)('searches only $title and preserves the submitted keyword across pagination and refresh', async ({ initial, mine, kind, placeholder }) => {
  const { mounted, posts, homeMenu } = setup(undefined, { initial, searchPage: true, lockedMode: true })
  await mounted.exposed.value.show()
  await nextTick()
  const input = findAll(mounted.root, target => target.type === 'input')[0]
  expect(input.props.placeholder).toBe(placeholder)
  const write = (value: string) => (input.props.onInput as (event: unknown) => void)({ detail: { value } })
  // Component events do not forward the parent's request Promise to the native input.
  const submit = async () => {
    ;(input.props.onConfirm as () => void)()
    await nextTick()
    await vi.waitFor(() => expect(input.props.disabled).toBe(false))
  }
  write('  本人帖子关键词  ')
  await submit()
  write('尚未提交的新关键词')
  await mounted.exposed.value.loadMore()
  await mounted.exposed.value.refresh()
  expect(posts.mock.calls.slice(1).map(([, query]) => query)).toEqual([
    expect.objectContaining({ page: 1, mine, kind, tag: '', search: '本人帖子关键词' }),
    expect.objectContaining({ page: 2, mine, kind, tag: '', search: '本人帖子关键词' }),
    expect.objectContaining({ page: 1, mine, kind, tag: '', search: '本人帖子关键词' }),
  ])
  const button = findAll(mounted.root, target => target.type === 'button' && text(target) === '搜索')[0]
  await (button.props.onTap as () => Promise<void>)()
  await nextTick()
  await vi.waitFor(() => expect(input.props.disabled).toBe(false))
  expect(posts).toHaveBeenLastCalledWith('school', expect.objectContaining({ page: 1, mine, kind, search: '尚未提交的新关键词' }), expect.any(Object))
  write('')
  await submit()
  expect(posts).toHaveBeenLastCalledWith('school', expect.objectContaining({ page: 1, mine, kind, search: '' }), expect.any(Object))
  expect(homeMenu).not.toHaveBeenCalled()
  mounted.unmount()
})

it('removes an uncollected post when returning to my collections without switching to discovery', async () => {
  const { mounted, posts, homeMenu, interactionState } = setup(undefined, { initial: 'collect', searchPage: true, lockedMode: true })
  await mounted.exposed.value.show()
  invalidations.invalidatePost('scope:user', 'school', 'page-1')
  interactionState.mockResolvedValue({ audit_status: 'approved', visibility: 'visible', collected: false })
  await mounted.exposed.value.show()
  await nextTick()
  expect(interactionState).toHaveBeenCalledWith('school', 'page-1')
  expect(findAll(mounted.root, target => target.props.class === 'test-card')).toHaveLength(0)
  expect(posts).toHaveBeenCalledOnce()
  expect(homeMenu).not.toHaveBeenCalled()
  mounted.unmount()
})

it('loads only following content once on overlapping shows and keeps submitted search scoped', async () => {
  const { mounted, posts, homeMenu, operationsShow, hotPostsShow, navigate } = setup(undefined, { initial: 'following', lockedMode: true })
  await Promise.all([mounted.exposed.value.show(), mounted.exposed.value.show()])
  await nextTick()
  expect(posts).toHaveBeenCalledOnce()
  expect(posts).toHaveBeenLastCalledWith('school', expect.objectContaining({ kind: 'following', mine: false, tag: '' }), expect.any(Object))
  expect(homeMenu).not.toHaveBeenCalled()
  expect(operationsShow).not.toHaveBeenCalled()
  expect(hotPostsShow).not.toHaveBeenCalled()
  const input = findAll(mounted.root, target => target.type === 'input')[0]
  expect(input.props.placeholder).toBe('搜索关注内容')
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '  作者内容  ' } })
  await (input.props.onConfirm as () => Promise<void>)()
  await nextTick()
  await vi.waitFor(() => expect(input.props.disabled).toBe(false))
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '未提交' } })
  await mounted.exposed.value.loadMore()
  expect(posts).toHaveBeenLastCalledWith('school', expect.objectContaining({ kind: 'following', search: '作者内容', page: 2, tag: '' }), expect.any(Object))
  tap(findAll(mounted.root, target => target.type === 'button' && target.props['aria-label'] === '查看关注的人')[0])
  expect(navigate).toHaveBeenCalledWith('/pages/user/attentions')
  mounted.unmount()
})

it('clears both draft and applied following search and distinguishes empty results from no content', async () => {
  const { mounted, posts } = setup(undefined, { initial: 'following', lockedMode: true })
  posts.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  await mounted.exposed.value.show(); await nextTick()
  expect(text(mounted.root)).toContain('暂无关注内容')
  const input = findAll(mounted.root, target => target.type === 'input')[0]
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '  作者  ' } }); await nextTick()
  posts.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  ;(input.props.onConfirm as () => void)()
  await vi.waitFor(() => expect(text(mounted.root)).toContain('没有匹配的关注内容'))
  expect(text(mounted.root)).not.toContain('去首页看看')
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '新草稿' } }); await nextTick()
  tap(findAll(mounted.root, target => target.props['aria-label'] === '清除搜索')[0])
  await nextTick()
  await vi.waitFor(() => expect(input.props.disabled).toBe(false))
  expect(posts).toHaveBeenLastCalledWith('school', expect.objectContaining({ kind: 'following', page: 1, search: '' }), expect.any(Object))
  expect(input.props.value).toBe('')
  expect(findAll(mounted.root, target => target.props['aria-label'] === '清除搜索')).toHaveLength(0)
  mounted.unmount()
})

it('keeps the following people navigation available while search is loading', async () => {
  const { mounted, posts, navigate } = setup(undefined, { initial: 'following', lockedMode: true })
  let finish!: (value: Awaited<ReturnType<typeof posts>>) => void
  posts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const showing = mounted.exposed.value.show()
  await vi.waitFor(() => expect(posts).toHaveBeenCalledOnce())
  await nextTick()
  expect(findAll(mounted.root, target => target.type === 'input')[0].props.disabled).toBe(true)
  const navigation = findAll(mounted.root, target => target.props['aria-label'] === '查看关注的人')[0]
  expect(navigation.props.disabled).not.toBe(true)
  tap(navigation)
  expect(navigate).toHaveBeenCalledWith('/pages/user/attentions')
  expect(text(mounted.root)).not.toContain('暂无关注内容')
  finish({ items: [], page: { has_more: false } }); await showing
  mounted.unmount()
})

it('refreshes following after relation changes even when another list acknowledged the post', async () => {
  const { mounted, posts } = setup(undefined, { initial: 'following', lockedMode: true })
  await mounted.exposed.value.show()
  mounted.exposed.value.hide()
  invalidations.invalidatePost('scope:user', 'school', 'other-post', false, 'author')
  const dirty = invalidations.invalidatedPosts('scope:user', 'school')[0]
  invalidations.acknowledgePost('scope:user', 'school', dirty.id, dirty.version)
  posts.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  await mounted.exposed.value.show()
  await nextTick()
  expect(posts).toHaveBeenCalledTimes(2)
  expect(text(mounted.root)).toContain('暂无关注内容，可去首页发现感兴趣的人')
  expect(findAll(mounted.root, target => target.props.class === 'test-card')).toHaveLength(0)
  mounted.unmount()
})

it('does not refresh following for another account or school relation change', async () => {
  const { mounted, posts } = setup(undefined, { initial: 'following', lockedMode: true })
  await mounted.exposed.value.show()
  invalidations.invalidateFollow('scope:other', 'school')
  invalidations.invalidateFollow('scope:user', 'other-school')
  await mounted.exposed.value.show()
  expect(posts).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('reloads on quick return without waiting for a hidden request', async () => {
  const { mounted, posts } = setup(undefined, { initial: 'following', lockedMode: true })
  let finish!: (value: Awaited<ReturnType<typeof posts>>) => void
  posts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const first = mounted.exposed.value.show()
  await vi.waitFor(() => expect(posts).toHaveBeenCalledOnce())
  mounted.exposed.value.hide()
  const second = mounted.exposed.value.show()
  await second
  expect(posts).toHaveBeenCalledTimes(2)
  finish({ items: [], page: { has_more: false } })
  await Promise.all([first, second]); await nextTick()
  expect(posts).toHaveBeenCalledTimes(2)
  expect(findAll(mounted.root, target => target.props.class === 'test-card')).toHaveLength(1)
  mounted.unmount()
})

it('shows recoverable school errors and only shows uncached loading while fetching the list', async () => {
  const { mounted, requireSchool, posts } = setup()
  expect(text(mounted.root)).not.toContain('暂无内容')
  expect(text(mounted.root)).not.toContain('正在加载')
  requireSchool.mockRejectedValueOnce(new Error('学校网络失败'))
  await mounted.exposed.value.show()
  expect(text(mounted.root)).toContain('学校网络失败')
  expect(text(mounted.root)).not.toContain('暂无内容')
  expect(posts).not.toHaveBeenCalled()
  let finish!: (value: Awaited<ReturnType<typeof posts>>) => void
  posts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const opening = mounted.exposed.value.show()
  await vi.waitFor(() => expect(text(mounted.root)).toContain('正在加载'))
  finish({ items: [], page: { has_more: false } })
  await opening; await nextTick()
  expect(text(mounted.root)).toContain('暂无内容')
  mounted.unmount()
})

it('reloads the feed after capped invalidations evict an offscreen content update', async () => {
  const { mounted, posts } = setup()
  await mounted.exposed.value.show()
  for (let index = 0; index <= invalidations.MAX_PENDING_INVALIDATIONS; index++) invalidations.invalidatePost('scope:user', 'school', `other-${index}`, true)
  expect(invalidations.invalidatedPosts('scope:user', 'school')).toHaveLength(invalidations.MAX_PENDING_INVALIDATIONS)
  await mounted.exposed.value.show()
  expect(posts).toHaveBeenCalledTimes(2)
  await mounted.exposed.value.show()
  expect(posts).toHaveBeenCalledTimes(2)
  mounted.unmount()
})

it('discards an older list page and reloads page one after personal preferences change', async () => {
  const { mounted, posts } = setup()
  await mounted.exposed.value.show()
  let finish!: (value: Awaited<ReturnType<typeof posts>>) => void
  posts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const loading = mounted.exposed.value.loadMore()
  await vi.waitFor(() => expect(posts).toHaveBeenCalledTimes(2))
  invalidations.markPostHidden('scope:user', 'school', 'page-2', true)
  invalidations.invalidatePreference()
  finish({ items: [{ id: 'page-2', title: '旧的已屏蔽内容', excerpt: '旧的已屏蔽内容', cover: null, image_previews: [], image_count: 0 }], page: { has_more: false } })
  await loading
  await vi.waitFor(() => expect(posts).toHaveBeenCalledTimes(3))
  await nextTick()
  expect(posts.mock.calls[2][1].page).toBe(1)
  expect(text(mounted.root)).not.toContain('旧的已屏蔽内容')
  mounted.unmount()
})

it.each([2, 4])('holds the pagination window at page %i until the reader accepts new pin ordering', async lastPage => {
  const { mounted, posts, obscured } = setup()
  const updateRows = () => findAll(mounted.root, node => node.props.class === 'feed-update-row')
  await mounted.exposed.value.show()
  expect(updateRows()).toHaveLength(0)
  for (let page = 2; page <= lastPage; page++) await mounted.exposed.value.loadMore()
  mounted.exposed.value.hide()
  posts.mockResolvedValueOnce({ items: [{ id: 'pinned', audit_status: 'approved', visibility: 'visible', title: '公告', excerpt: '置顶公告', cover: null, image_previews: [], image_count: 0 }], page: { has_more: false } })
  await Promise.all([mounted.exposed.value.show(), mounted.exposed.value.show()])
  await nextTick()
  expect(posts).toHaveBeenCalledTimes(lastPage + 1)
  expect(posts.mock.calls[lastPage][1].page).toBe(1)
  const cards = () => findAll(mounted.root, node => node.props.class === 'test-card')
  expect(cards()).toHaveLength(lastPage === 2 ? 2 : 1)
  expect(text(mounted.root)).not.toContain('置顶公告')
  expect(uni.pageScrollTo).not.toHaveBeenCalled()
  expect(updateRows()).toHaveLength(1)
  const row = updateRows()[0]
  const siblings = row.parent!.children
  expect(siblings[siblings.indexOf(row) + 1].props.class).toBe('feed-list')
  obscured.value = true; await nextTick()
  expect(updateRows()).toHaveLength(0)
  obscured.value = false; await nextTick()
  const actions = findAll(updateRows()[0], node => node.type === 'button')
  expect(actions.map(text)).toEqual(['查看更新'])
  const update = actions[0]
  expect(update.props['hover-class']).toBe('feed-update-pressed')
  const position = positionQuery()
  tap(update); tap(update)
  await vi.waitFor(() => expect(position.query.exec).toHaveBeenCalledOnce())
  expect(update.props.disabled).toBe(true)
  expect(text(update)).toBe('更新中…')
  position.finish()
  await vi.waitFor(() => expect(cards().map(text)).toEqual(['置顶公告']))
  expect(updateRows()).toHaveLength(0)
  expect(posts).toHaveBeenCalledTimes(lastPage + 1)
  expect(position.query.exec).toHaveBeenCalledOnce()
  expect(uni.pageScrollTo).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('updates only the changed card on explicit refresh without scrolling or remounting siblings', async () => {
  const { mounted, posts } = setup()
  const items = Array.from({ length: 10 }, (_, index) => ({ ...cachedPost, id: `post-${index}`, excerpt: `帖子 ${index}` }))
  posts.mockResolvedValueOnce({ items, page: { has_more: false } })
  await mounted.exposed.value.show()
  const cards = () => findAll(mounted.root, node => node.props.class === 'test-card')
  const before = cards()
  expect(before).toHaveLength(10)
  const changed = items.map((post, index) => index === 3 ? { ...post, excerpt: '只更新第四条' } : { ...post })
  posts.mockResolvedValueOnce({ items: changed, page: { has_more: false } })
  await mounted.exposed.value.refresh()
  await nextTick()
  const after = cards()
  after.forEach((card, index) => expect(card).toBe(before[index]))
  expect(after.map(text)).toEqual(changed.map(post => post.excerpt))
  expect(uni.pageScrollTo).not.toHaveBeenCalled()
  expect(findAll(mounted.root, node => node.props.class === 'feed-update-row')).toHaveLength(0)
  mounted.unmount()
})
