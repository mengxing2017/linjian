import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { createUserHome } from '../src/pages/user/features/community/use-user-home'
import type { UserProfile } from '../src/features/community/api'
import { isPersonallyHidden } from '../src/features/community/api'
import * as contentPreferences from '../src/features/community/content-preferences'
import * as contentDeletion from '../src/pages/user/features/community/content-deletion'
import { useRowSwipe } from '../src/pages/user/features/community/use-row-swipe'

vi.mock('../src/features/community/user-home-navigation', () => ({ validCommunityUserId: (value: string) => /^[0-9a-f-]{36}$/.test(value) }))
afterEach(() => vi.unstubAllGlobals())
const school = '11111111-1111-4111-8111-111111111111'
const user = '22222222-2222-4222-8222-222222222222'
const blank = defineComponent({ setup: () => () => h('view') })
const card = defineComponent({ setup: (_props, { slots }) => () => h('view', slots.more?.()) })
async function flush() { for (let turn = 0; turn < 8; turn++) await nextTick() }
function setup(own = false, canFollow = !own, badges?: UserProfile['verification_badges'], cancelled = false) {
  const value: UserProfile = {
    id: user, school_id: school, nickname: '小林', school_name: '邻间大学', avatar_url: null, avatar_version: null, verification_badges: badges,
    stats: { post_count: 12, collection_count: 8, received_like_count: 24, received_collect_count: 6, following_count: 3, follower_count: 9 },
    viewer: { is_self: own, following: false, followed_by: false, can_follow: canFollow, can_view_likes: own, likes_visibility: 'private' },
    ...(own ? { preference_revision: 0 } : {}),
  }
  const api = {
    userProfile: vi.fn().mockResolvedValue(value), userPosts: vi.fn().mockResolvedValue({ items: [] }),
    userComments: vi.fn().mockResolvedValue({ items: [] }), userLikedPosts: vi.fn().mockResolvedValue({ items: [] }),
    remove: vi.fn().mockResolvedValue(null), deleteComment: vi.fn().mockResolvedValue(null),
    setProfilePreferences: vi.fn().mockResolvedValue({ ...value, preference_revision: 1, viewer: { ...value.viewer, likes_visibility: 'public' } }),
  }
  const confirm = vi.fn().mockResolvedValue(true), navigate = vi.fn(), showToast = vi.fn()
  const setUserFollow = vi.fn().mockResolvedValue({ ...value, viewer: { ...value.viewer, following: true } })
  vi.stubGlobal('uni', { pageScrollTo: vi.fn(), showToast, showModal: vi.fn(({ success }) => success?.({ confirm: true })), showActionSheet: vi.fn().mockResolvedValue({ tapIndex: 0 }) })
  const screen = component(new URL('../src/pages/user/features/community/UserHome.vue', import.meta.url), {
    './api': { communityApi: api, isPersonallyHidden }, './content-preferences': contentPreferences, '../identity/session': { session: { user: { id: own ? user : school } } },
    '../school-context/context': { scopeKey: () => 'scope', schoolContext: { id: school }, requireSchool: async () => true, onScopeChange: () => vi.fn() },
    '../../shared/use-page': { navigate, confirm, handlePageError: () => '请求失败' },
    './use-user-home': { createUserHome }, './user-follow': { setUserFollow }, './post-invalidations': { invalidateFollow: vi.fn(), invalidatePost: vi.fn() },
    './content-deletion': contentDeletion, './use-row-swipe': { useRowSwipe },
    './HomeDeletionRow.vue': { default: component(new URL('../src/pages/user/features/community/HomeDeletionRow.vue', import.meta.url), {}) },
    './user-home-navigation': { openUserHome: vi.fn(), cancelledHomePath: (_school: string, kind: string) => `/pages/user/relations?school=${school}&mode=cancelled&kind=${kind}` }, '../../shared/content-date': { formatContentTime: () => '', formatContentTimestamp: () => '' },
    './use-cancelled-home-scope': { useCancelledHomeScope: () => ({ available: ref(true), loading: ref(false), reset: vi.fn(), show: vi.fn() }) },
    './use-post-list-actions': { createPostListActions: () => ({ reset: vi.fn(), pending: ref([]), errors: ref({}), unconfirmed: ref([]) }) },
    './CommunityUserAvatar.vue': { default: blank }, './AuthorAvatar.vue': { default: blank }, '../../../../features/community/post-presentation/post-card/PostCard.vue': { default: card },
    '../../shared/PageStatus.vue': { default: blank }, '../../shared/PageWindow.vue': { default: blank },
    '../miniapp-users/PhoneBindingPanel.vue': { default: blank },
  })
  const mounted = mount(screen, { school, user: cancelled ? '' : user, cancelled })
  return { mounted, api, confirm, navigate, showToast, setUserFollow }
}

it('renders the shared home layout with no user data and switches tabs without requesting content', async () => {
  const { mounted, api, navigate } = setup(false, false, undefined, true)
  await mounted.exposed.value.show()
  expect(text(mounted.root)).toContain('账户已注销')
  expect(text(mounted.root)).not.toMatch(/小林|邻间大学|编辑资料|＋ 关注/)
  expect(findAll(mounted.root, node => node.props.class === 'stat-number').map(text)).toEqual(Array(6).fill('0'))
  expect(text(mounted.root)).toContain('暂无可查看的动态')
  tap(button(mounted.root, '评论')); await flush()
  expect(text(mounted.root)).toContain('暂无可查看的评论')
  tap(button(mounted.root, '赞同')); await flush()
  expect(text(mounted.root)).toContain('还没有可查看的赞同')
  tap(findAll(mounted.root, node => node.props['aria-label'] === '关注 0，查看详情')[0])
  expect(navigate).toHaveBeenCalledWith(`/pages/user/relations?school=${school}&mode=cancelled&kind=following`)
  await mounted.exposed.value.refresh(); await mounted.exposed.value.loadMore()
  for (const request of [api.userProfile, api.userPosts, api.userComments, api.userLikedPosts]) expect(request).not.toHaveBeenCalled()
  mounted.unmount()
})
it('deletes a versioned reply from its swipe action without opening the post', async () => {
  const { mounted, api, navigate } = setup(true)
  const reply = { id: 'reply', school_id: school, post_id: 'post', author_id: user, author_name: '小林', content: '简短回复', created_at: '2026-11-21T00:00:00Z', audit_status: 'pending', parent_id: 'parent', revision: 4, can_open_post: true, post: { id: 'post', title: '帖子', excerpt: '正文' } }
  api.userComments.mockResolvedValueOnce({ items: [reply] })
  await mounted.exposed.value.show()
  tap(button(mounted.root, '评论'))
  await flush()
  const [row] = findAll(mounted.root, node => Array.isArray(node.props.class) ? node.props.class.includes('home-deletion-row') : String(node.props.class).includes('home-deletion-row'))
  const touch = (clientX: number) => ({ touches: [{ clientX, clientY: 20 }] })
  ;(row.props.onTouchstart as (event: unknown) => void)(touch(100))
  ;(row.props.onTouchmove as (event: unknown) => void)(touch(30))
  ;(row.props.onTouchend as () => void)()
  await flush()
  tap(button(mounted.root, '删除'))
  await flush()
  expect(api.deleteComment).toHaveBeenCalledExactlyOnceWith(school, { id: reply.id, revision: 4 })
  expect(navigate).not.toHaveBeenCalled()
  expect(text(mounted.root)).not.toContain('简短回复')
  mounted.unmount()
})
it('deletes an own draft from the post list menu and hides the entry on the likes tab', async () => {
  const { mounted, api, navigate } = setup(true)
  const post = { id: 'post', school_id: school, author_id: user, excerpt: '草稿', image_previews: [], revision: 3, audit_status: 'pending', visibility: 'visible' }
  api.userPosts.mockResolvedValueOnce({ items: [post] })
  api.userLikedPosts.mockResolvedValue({ items: [post] })
  await mounted.exposed.value.show()
  await flush()
  const [more] = findAll(mounted.root, node => node.props['aria-label'] === '更多帖子操作')
  tap(more)
  await flush()
  expect(api.remove).toHaveBeenCalledExactlyOnceWith(school, { id: post.id, revision: 3 })
  expect(navigate).not.toHaveBeenCalled()
  tap(button(mounted.root, '赞同'))
  await flush()
  expect(findAll(mounted.root, node => node.props['aria-label'] === '更多帖子操作')).toHaveLength(0)
  mounted.unmount()
})
function button(root: ReturnType<typeof mount>['root'], label: string) {
  return findAll(root, node => node.type === 'button' && text(node).trim() === label)[0]
}
it('shows certification icons after the name and both identity labels before the school', async () => {
  const { mounted } = setup(false, true, ['merchant', 'student'])
  await mounted.exposed.value.show(); await flush()
  const heading = findAll(mounted.root, node => node.props.class === 'profile-heading')[0]
  expect(text(heading)).toBe('小林')
  expect(findAll(heading, node => node.type === 'image').map(node => node.props['aria-label'])).toEqual(['学生认证', '商户认证'])
  const labels = findAll(mounted.root, node => node.props.class === 'verification-labels')[0]
  expect(labels.parent).toBe(heading.parent)
  expect(labels.children.filter(node => node.type === 'text').map(text)).toEqual(['本校学生', '认证商户'])
  mounted.unmount()
})
it('renders six metrics, keeps other collections private and lazily shows private likes', async () => {
  const { mounted, api, showToast, navigate } = setup()
  await mounted.exposed.value.show(); await flush()
  expect(findAll(mounted.root, node => node.props.class === 'stat lj-button--plain')).toHaveLength(6)
  tap(button(mounted.root, '8收藏'))
  expect(showToast).toHaveBeenCalledWith({ title: '收藏内容仅本人可见', icon: 'none' })
  tap(button(mounted.root, '赞同')); await flush()
  expect(text(mounted.root)).toContain('赞同列表仅本人可见')
  expect(api.userLikedPosts).not.toHaveBeenCalled()
  expect(uni.pageScrollTo).toHaveBeenCalledWith({ scrollTop: 0, duration: 0 })
  tap(button(mounted.root, '9粉丝'))
  expect(navigate).toHaveBeenCalledWith(`/pages/user/relations?school=${school}&user=${user}&kind=followers`)
  mounted.unmount()
})
it('offers editing and confirms a single optimistic-version privacy write', async () => {
  const { mounted, api, confirm, navigate } = setup(true)
  await mounted.exposed.value.show(); await flush()
  tap(button(mounted.root, '编辑资料'))
  expect(navigate).toHaveBeenCalledWith('/pages/user/userInfo')
  tap(button(mounted.root, '赞同')); await flush()
  const privacy = button(mounted.root, '管理可见性')
  tap(privacy); tap(privacy); await flush()
  expect(confirm).toHaveBeenCalledOnce()
  expect(api.setProfilePreferences).toHaveBeenCalledOnce()
  expect(api.setProfilePreferences).toHaveBeenCalledWith(school, 'public', 0)
  mounted.unmount()
})
it('loads a simulated author home with following disabled', async () => {
  const { mounted, api, setUserFollow } = setup(false, false)
  await mounted.exposed.value.show(); await flush()
  expect(text(mounted.root)).toContain('小林')
  expect(api.userPosts).toHaveBeenCalledWith(school, user, expect.anything())
  const follow = button(mounted.root, '＋ 关注')
  expect(follow.props.disabled).toBe(true)
  tap(follow)
  expect(setUserFollow).not.toHaveBeenCalled()
  mounted.unmount()
})
it('deduplicates follow taps and ignores a result after hiding', async () => {
  const { mounted, setUserFollow } = setup()
  await mounted.exposed.value.show(); await flush()
  let finish!: (value: unknown) => void
  setUserFollow.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const follow = button(mounted.root, '＋ 关注')
  tap(follow); tap(follow)
  expect(setUserFollow).toHaveBeenCalledOnce()
  mounted.exposed.value.hide()
  finish({ viewer: { following: true } }); await flush()
  expect(text(mounted.root)).not.toContain('已关注')
  mounted.unmount()
})

it('restores relationship controls after refreshing an uncertain pending operation', async () => {
  const { mounted, setUserFollow } = setup()
  await mounted.exposed.value.show(); await flush()
  let finish!: (value: unknown) => void
  setUserFollow.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  tap(button(mounted.root, '＋ 关注')); await flush()
  expect(button(mounted.root, '＋ 关注').props.disabled).toBe(true)
  await mounted.exposed.value.refresh(); await flush()
  expect(button(mounted.root, '＋ 关注').props.disabled).toBe(false)
  finish({ viewer: { following: true } }); await flush()
  expect(text(mounted.root)).not.toContain('已关注')
  mounted.unmount()
})
