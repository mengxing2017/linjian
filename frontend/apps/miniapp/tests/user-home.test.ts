import { expect, it, vi } from 'vitest'
import { createUserHome } from '../src/pages/user/features/community/use-user-home'
import type { PostSummary, UserProfile } from '../src/features/community/api'
import { invalidatePreference, markPostHidden } from '../src/features/community/post-invalidations'

vi.mock('../src/features/community/user-home-navigation', () => ({ validCommunityUserId: (value: string) => /^[0-9a-f-]{36}$/.test(value) }))
const school = '11111111-1111-4111-8111-111111111111'
const user = '22222222-2222-4222-8222-222222222222'
const other = '33333333-3333-4333-8333-333333333333'
const profile = (canView = true): UserProfile => ({
  id: user, school_id: school, nickname: '同学', school_name: '学校', avatar_url: null, avatar_version: null,
  stats: { post_count: 2, collection_count: 1, received_like_count: 3, received_collect_count: 4, following_count: 5, follower_count: 6 },
  viewer: { is_self: false, following: false, followed_by: false, can_follow: true, can_view_likes: canView, likes_visibility: canView ? 'public' : 'private' },
})
const post = (id: string) => ({ id, school_id: school, author_id: user, title: '帖子', excerpt: '摘要', image_previews: [], cover: null, image_count: 0 } as unknown as PostSummary)
function setup() {
  const api = {
    userProfile: vi.fn().mockResolvedValue(profile()),
    userPosts: vi.fn().mockResolvedValue({ items: [post('post-1')], page: { has_more: true } }),
    userComments: vi.fn().mockResolvedValue({ items: [], page: { has_more: false } }),
    userLikedPosts: vi.fn().mockResolvedValue({ items: [post('liked')], page: { has_more: false } }),
  }
  const state = { school, routeSchool: school, user, scope: 'viewer:1' }
  const home = createUserHome({ api, scope: () => state.scope, school: () => state.school, routeSchool: () => state.routeSchool, user: () => state.user, prepare: vi.fn().mockResolvedValue(true), failure: cause => cause instanceof Error ? cause.message : '加载失败' })
  return { api, state, home }
}

it('omits disliked posts, likes and comments instead of offering a review list', async () => {
  const { api, state, home } = setup()
  const hidden = { ...post('hidden'), state: 'personally_hidden' } as unknown as PostSummary
  markPostHidden(state.scope, school, 'cached-hidden', true)
  api.userPosts.mockResolvedValueOnce({ items: [hidden, post('cached-hidden'), post('visible')], page: { has_more: true } })
  await home.show()
  expect(home.lists.posts.posts.map(item => item.id)).toEqual(['visible'])
  api.userLikedPosts.mockResolvedValueOnce({ items: [hidden, post('visible-like')], page: { has_more: false } })
  await home.select('likes')
  expect(home.lists.likes.posts.map(item => item.id)).toEqual(['visible-like'])
  api.userComments.mockResolvedValueOnce({ items: [{ id: 'hidden-comment', state: 'personally_hidden' }, { id: 'visible-comment' }] as never[], page: { has_more: false } })
  await home.select('comments')
  expect(home.lists.comments.comments.map(item => item.id)).toEqual(['visible-comment'])
  markPostHidden(state.scope, school, 'cached-hidden', false)
  home.hide()
})

it('does not briefly restore cached comments after returning from a dislike, even if refresh fails', async () => {
  const { api, home } = setup()
  api.userComments.mockResolvedValueOnce({ items: [{ id: 'previously-visible', post_id: 'post' }] as never[], page: { has_more: false } })
  await home.show()
  await home.select('comments')
  expect(home.lists.comments.comments).toHaveLength(1)
  home.hide()
  invalidatePreference()
  api.userComments.mockRejectedValueOnce(new Error('离线'))
  const showing = home.show()
  expect(home.lists.comments.comments).toEqual([])
  await showing
  expect(home.lists.comments.comments).toEqual([])
  home.hide()
})
it('loads only the active list and preserves independent paged lists without duplicate IDs', async () => {
  const { api, home } = setup()
  await home.show()
  expect(api.userPosts).toHaveBeenCalledOnce()
  expect(api.userComments).not.toHaveBeenCalled()
  expect(api.userLikedPosts).not.toHaveBeenCalled()
  api.userPosts.mockResolvedValueOnce({ items: [post('post-1'), post('post-2')], page: { has_more: false } })
  await home.loadMore()
  expect(home.lists.posts.posts.map(item => item.id)).toEqual(['post-1', 'post-2'])
  home.lists.posts.scroll = 500
  await home.select('comments')
  await home.select('posts')
  expect(home.lists.posts.page).toBe(2)
  expect(home.lists.posts.scroll).toBe(500)
  expect(api.userPosts).toHaveBeenCalledTimes(2)
})
it('does not request a private likes list and clears downloaded likes after privacy changes', async () => {
  const { api, home } = setup()
  api.userProfile.mockResolvedValueOnce(profile(false))
  await home.show()
  await home.select('likes')
  expect(api.userLikedPosts).not.toHaveBeenCalled()
  home.accept(profile())
  await home.load('likes')
  expect(home.lists.likes.posts).toHaveLength(1)
  home.accept(profile(false))
  expect(home.lists.likes.posts).toEqual([])
})
it('represents a late privacy error as private rather than an empty public list', async () => {
  const { api, home } = setup()
  await home.show()
  api.userLikedPosts.mockRejectedValueOnce({ code: 'profile_likes_private' })
  await home.select('likes')
  expect(home.profile.value?.viewer.can_view_likes).toBe(false)
  expect(home.lists.likes.error).toBe('')
  expect(home.lists.likes.busy).toBe(false)
})
it('does not let a late profile overwrite a different target or school', async () => {
  const { api, state, home } = setup()
  let finish!: (value: UserProfile) => void
  api.userProfile.mockReturnValueOnce(new Promise<UserProfile>(resolve => { finish = resolve }))
  const request = home.show()
  await Promise.resolve()
  state.user = other
  home.reset()
  finish(profile())
  await request
  expect(home.profile.value).toBeUndefined()
  expect(home.lists.posts.posts).toEqual([])
})
it('does not carry a late list into another account or a hidden page', async () => {
  const { api, state, home } = setup()
  await home.show()
  let finish!: (value: { items: PostSummary[]; page: { has_more: boolean } }) => void
  api.userLikedPosts.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const request = home.select('likes')
  home.hide(); state.scope = 'viewer:2'
  finish({ items: [post('private')], page: { has_more: false } })
  await request
  expect(home.lists.likes.posts).toEqual([])
})
it('rejects a mismatched school without making an API request', async () => {
  const { api, state, home } = setup()
  state.routeSchool = other
  await home.show()
  expect(home.unavailable.value).toBe(true)
  expect(api.userProfile).not.toHaveBeenCalled()
  expect(api.userPosts).not.toHaveBeenCalled()
})
it('retains earlier pages on load-more failure and retries the same next page', async () => {
  const { api, home } = setup()
  await home.show()
  api.userPosts.mockRejectedValueOnce(new Error('网络异常'))
  await home.loadMore()
  expect(home.lists.posts.posts).toHaveLength(1)
  expect(home.lists.posts.error).toBe('网络异常')
  expect(home.lists.posts.page).toBe(1)
  await home.loadMore()
  expect(api.userPosts).toHaveBeenLastCalledWith(school, user, 2)
  expect(home.lists.posts.error).toBe('')
})
it('clears cached private likes when leaving and rechecks all capabilities on return', async () => {
  const { api, home } = setup()
  await home.show(); await home.select('likes')
  home.hide()
  expect(home.lists.likes.posts).toEqual([])
  api.userProfile.mockResolvedValueOnce(profile(false))
  await home.show()
  expect(home.profile.value?.viewer.can_view_likes).toBe(false)
  expect(api.userLikedPosts).toHaveBeenCalledOnce()
})

it('bounds each list to three pages and can reload the previous window', async () => {
  const { api, home } = setup()
  await home.show()
  for (const page of [2, 3, 4]) {
    api.userPosts.mockResolvedValueOnce({ items: [post(`post-${page}`)], page: { has_more: true } })
    await home.loadMore()
  }
  expect(home.lists.posts.posts.map(item => item.id)).toEqual(['post-4'])
  api.userPosts.mockResolvedValueOnce({ items: [post('post-1')], page: { has_more: true } })
  await home.load('posts', false, 1)
  expect(home.lists.posts.page).toBe(1)
  expect(home.lists.posts.posts.map(item => item.id)).toEqual(['post-1'])
  api.userPosts.mockRejectedValueOnce(new Error('上一组读取失败'))
  await home.load('posts', false, 4)
  await home.retry()
  expect(api.userPosts).toHaveBeenLastCalledWith(school, user, 4)
})

it('does not overwrite newer profile capabilities with an older header request', async () => {
  const { api, home } = setup()
  await home.show()
  let finish!: (value: UserProfile) => void
  api.userProfile.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const older = home.header()
  api.userProfile.mockResolvedValueOnce(profile(false))
  await home.header()
  finish(profile())
  await older
  expect(home.profile.value?.viewer.can_view_likes).toBe(false)
})

it('revalidates the current bounded window on return and refreshes from page one on pull-down', async () => {
  const { api, home } = setup()
  api.userPosts.mockImplementation(async (_school, _user, page) => ({ items: [post(`post-${page}`)], page: { has_more: true } }))
  await home.show()
  for (const page of [2, 3, 4, 5]) { await home.loadMore(); expect(home.lists.posts.page).toBe(page) }
  home.lists.posts.scroll = 640
  home.hide(); api.userPosts.mockClear()
  await home.show()
  expect(api.userPosts.mock.calls.map(args => args[2])).toEqual([4, 5])
  expect(home.lists.posts.posts.map(item => item.id)).toEqual(['post-4', 'post-5'])
  expect(home.lists.posts.scroll).toBe(640)
  await home.refresh()
  expect(home.lists.posts.page).toBe(1)
  expect(home.lists.posts.scroll).toBe(0)
})

it('keeps an inactive tabs window and scroll position when revalidating after return', async () => {
  const { api, home } = setup()
  api.userComments.mockResolvedValue({ items: [], page: { has_more: true } })
  await home.show(); await home.select('comments'); await home.loadMore()
  home.lists.comments.scroll = 800
  await home.select('posts')
  home.hide(); await home.show(); api.userComments.mockClear()
  await home.select('comments')
  expect(api.userComments.mock.calls.map(args => args[2])).toEqual([1, 2])
  expect(home.lists.comments.page).toBe(2)
  expect(home.lists.comments.scroll).toBe(800)
})
