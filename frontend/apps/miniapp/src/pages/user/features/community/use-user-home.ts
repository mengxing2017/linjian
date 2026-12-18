import { shallowReactive, ref, shallowRef } from 'vue'
import { isPersonallyHidden, type communityApi, type PostListItem as CommunityPost, type UserProfile, type UserProfileComment } from '../../../../features/community/api'
import { feedSummary } from '../../../../features/community/post-feed-card'
import { contentPreferenceVersion, isPostHidden, maskPostList } from '../../../../features/community/post-invalidations'
import { validCommunityUserId } from '../../../../features/community/user-home-navigation'
import { mergePageWindow, windowStart } from '../../../../shared/page-window'

export type UserHomeTab = 'posts' | 'comments' | 'likes'
interface Environment {
  api: Pick<typeof communityApi, 'userProfile' | 'userPosts' | 'userComments' | 'userLikedPosts'>
  scope: () => string
  school: () => string
  routeSchool: () => string
  user: () => string
  prepare: () => Promise<boolean>
  failure: (cause: unknown) => string
}
function listState() { return { posts: [] as CommunityPost[], comments: [] as UserProfileComment[], page: 0, more: false, loaded: false, busy: false, error: '', retryPage: undefined as number | undefined, scroll: 0, turn: 0 } }

export function createUserHome(env: Environment) {
  const profile = shallowRef<UserProfile>()
  const tab = ref<UserHomeTab>('posts')
  const loading = ref(false), error = ref(''), unavailable = ref(false)
  const lists = { posts: shallowReactive(listState()), comments: shallowReactive(listState()), likes: shallowReactive(listState()) }
  let generation = 0, headerTurn = 0, visible = false
  let preferenceRevision = contentPreferenceVersion()
  function syncPreferences() {
    const changed = preferenceRevision !== contentPreferenceVersion()
    preferenceRevision = contentPreferenceVersion()
    for (const state of Object.values(lists)) {
      state.posts = maskPostList(env.scope(), env.school(), state.posts)
      state.comments = changed ? [] : state.comments.filter(item => !isPersonallyHidden(item) && !isPostHidden(env.scope(), env.school(), item.post_id))
      if (changed) state.loaded = false
    }
  }
  const key = () => `${env.scope()}:${env.routeSchool()}:${env.user()}`
  const capture = () => { const turn = generation, scope = key(); return () => visible && turn === generation && scope === key() }
  function clearLists() { for (const kind of ['posts', 'comments', 'likes'] as const) Object.assign(lists[kind], listState()) }
  function reset() { generation++; profile.value = undefined; loading.value = false; error.value = ''; unavailable.value = false; clearLists() }
  function accept(value: UserProfile) {
    profile.value = value
    if (!value.viewer.can_view_likes) Object.assign(lists.likes, listState(), { loaded: true })
  }
  async function header(preserveOnError = false) {
    const active = capture(), turn = ++headerTurn
    const current = () => active() && turn === headerTurn
    if (!current()) return false
    loading.value = true; error.value = ''
    try {
      const value = await env.api.userProfile(env.school(), env.user())
      if (!current()) return false
      accept(value)
      return true
    } catch (cause) {
      if (current()) {
        unavailable.value = !!cause && typeof cause === 'object' && 'status' in cause && [403, 404].includes(Number(cause.status))
        if (!preserveOnError || unavailable.value) { profile.value = undefined; clearLists() }
        error.value = unavailable.value ? '该用户主页暂不可访问' : env.failure(cause)
      }
      return false
    } finally { if (current()) loading.value = false }
  }
  async function load(kind = tab.value, more = false, target?: number) {
    if (!visible || !profile.value || (kind === 'likes' && !profile.value.viewer.can_view_likes)) return
    const state = lists[kind]
    if (state.busy || (more && !state.more)) return
    const current = capture(), turn = ++state.turn, next = target ?? (more ? state.page + 1 : 1)
    state.busy = true; state.error = ''
    try {
      const result = kind === 'comments' ? await env.api.userComments(env.school(), env.user(), next) :
        kind === 'likes' ? await env.api.userLikedPosts(env.school(), env.user(), next) : await env.api.userPosts(env.school(), env.user(), next)
      if (!current() || turn !== state.turn) return
      if (kind === 'comments') {
        const rows = result.items as UserProfileComment[]
        state.comments = mergePageWindow(state.comments, state.page, rows, next).filter(item => !isPersonallyHidden(item) && !isPostHidden(env.scope(), env.school(), item.post_id))
      } else {
        const rows = maskPostList(env.scope(), env.school(), (result.items as Awaited<ReturnType<typeof env.api.userPosts>>['items']).map(feedSummary))
        state.posts = mergePageWindow(state.posts, state.page, rows, next)
      }
      state.page = next; state.more = !!result.page?.has_more; state.loaded = true; state.retryPage = undefined
    } catch (cause) {
      if (!current() || turn !== state.turn) return
      if (kind === 'likes' && cause && typeof cause === 'object' && 'code' in cause && cause.code === 'profile_likes_private') {
        Object.assign(state, listState(), { loaded: true })
        if (profile.value) accept({ ...profile.value, viewer: { ...profile.value.viewer, can_view_likes: false, likes_visibility: 'private' } })
      } else { state.error = env.failure(cause); state.retryPage = next }
    } finally { if (current() && turn === state.turn) state.busy = false }
  }
  async function show() {
    visible = true; generation++; unavailable.value = false
    syncPreferences()
    const current = capture()
    if (!validCommunityUserId(env.user()) || !validCommunityUserId(env.routeSchool()) || env.routeSchool() !== env.school()) {
      profile.value = undefined; clearLists(); unavailable.value = true; error.value = '该用户主页暂不可访问'; return
    }
    loading.value = true
    for (const state of Object.values(lists)) { state.posts = maskPostList(env.scope(), env.school(), state.posts); state.busy = false; state.loaded = false; state.turn++ }
    try {
      const prepared = await env.prepare()
      if (!current()) return
      if (!prepared || env.routeSchool() !== env.school()) { profile.value = undefined; clearLists(); unavailable.value = true; error.value = '该用户主页暂不可访问'; return }
      if (await header() && current()) await loadWindow(tab.value)
    } catch (cause) { if (current()) { profile.value = undefined; clearLists(); error.value = env.failure(cause) } }
    finally { if (current()) loading.value = false }
  }
  function hide() {
    visible = false; generation++; loading.value = false
    for (const state of Object.values(lists)) { state.busy = false; state.turn++ }
    if (!profile.value?.viewer.is_self) Object.assign(lists.likes, listState())
  }
  async function loadWindow(kind: UserHomeTab) {
    const current = capture(), last = Math.max(1, lists[kind].page)
    await load(kind, false, windowStart(last))
    while (current() && kind === tab.value && lists[kind].page < last && lists[kind].more && !lists[kind].busy && !lists[kind].error) await load(kind, true)
  }
  async function select(kind: UserHomeTab) { syncPreferences(); tab.value = kind; if (!lists[kind].loaded) await loadWindow(kind) }
  function removeDeleted(kind: 'posts' | 'comments', id: string) {
    const affected = kind === 'posts' ? ['posts', 'comments', 'likes'] as const : ['comments'] as const
    for (const name of affected) {
      const state = lists[name]
      state.turn++
      state.busy = false
      state.loaded = false
      if (kind === 'posts') {
        state.posts = state.posts.filter(item => item.id !== id)
        state.comments = state.comments.filter(item => item.post_id !== id)
      } else state.comments = state.comments.filter(item => item.id !== id)
    }
  }
  async function reconcileDeletion(kind: 'posts' | 'comments') {
    const current = capture()
    await Promise.all([header(true), loadWindow(kind)])
    return current() && !error.value && !lists[kind].error
  }
  function refresh() { lists[tab.value].page = 0; lists[tab.value].scroll = 0; return show() }
  return { profile, tab, lists, loading, error, unavailable, show, hide, reset, header, accept, capture, select, load, removeDeleted, reconcileDeletion, retry: (kind = tab.value) => load(kind, false, lists[kind].retryPage), loadMore: () => load(tab.value, true), refresh, isVisible: () => visible }
}
