import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { mergePageWindow } from '../src/shared/page-window'

afterEach(() => vi.unstubAllGlobals())
const school = '11111111-1111-4111-8111-111111111111'
const user = '22222222-2222-4222-8222-222222222222'
const target = '33333333-3333-4333-8333-333333333333'
const blank = defineComponent({ setup: () => () => h('view') })
async function flush() { for (let turn = 0; turn < 8; turn++) await nextTick() }
function setup() {
  const item = { id: target, school_id: school, nickname: '林同学', avatar_url: null, avatar_version: null, following: true, followed_by: true, can_follow: true }
  const api = { userRelations: vi.fn().mockResolvedValue({ items: [item], page: { has_more: false } }) }
  const confirm = vi.fn().mockResolvedValue(true), openUserHome = vi.fn()
  const setUserFollow = vi.fn().mockResolvedValue({ viewer: { following: false, followed_by: true, can_follow: true } })
  const scope = { value: 'scope' }
  const screen = component(new URL('../src/features/community/UserRelations.vue', import.meta.url), {
    './api': { communityApi: api }, '../identity/session': { session: { user: { id: user } } },
    '../school-context/context': { scopeKey: () => scope.value, schoolContext: { id: school }, requireSchool: async () => true, onScopeChange: () => vi.fn() },
    '../../shared/use-page': { confirm, handlePageError: () => '加载失败' },
    './user-home-navigation': { openUserHome, validCommunityUserId: () => true },
    './user-follow': { setUserFollow }, './post-invalidations': { invalidateFollow: vi.fn() },
    './CommunityUserAvatar.vue': { default: blank }, '../../shared/PageStatus.vue': { default: blank },
    '../../shared/PageWindow.vue': { default: blank }, '../../shared/page-window': { mergePageWindow },
  })
  return { mounted: mount(screen, { school, user }), api, confirm, openUserHome, setUserFollow, scope }
}
it('loads a scoped relationship tab and opens a member homepage', async () => {
  const { mounted, api, openUserHome } = setup()
  await mounted.exposed.value.show(); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, user, 'following', 1, '')
  tap(findAll(mounted.root, node => node.props['aria-label'] === '进入林同学的个人主页')[0])
  expect(openUserHome).toHaveBeenCalledWith(target)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '粉丝')[0]); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, user, 'followers', 1, '')
  mounted.unmount()
})
it('confirms unfollow once and reloads the owners following list', async () => {
  const { mounted, api, confirm, setUserFollow } = setup()
  await mounted.exposed.value.show(); await flush()
  api.userRelations.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  const follow = findAll(mounted.root, node => node.type === 'button' && text(node) === '互相关注')[0]
  tap(follow); tap(follow); await flush()
  expect(confirm).toHaveBeenCalledOnce()
  expect(setUserFollow).toHaveBeenCalledExactlyOnceWith(school, target, false)
  expect(text(mounted.root)).toContain('还没有关注的人')
  mounted.unmount()
})
it('discards a confirmed action after the viewer scope changes', async () => {
  const { mounted, confirm, setUserFollow, scope } = setup()
  await mounted.exposed.value.show(); await flush()
  let finish!: (value: boolean) => void
  confirm.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '互相关注')[0])
  scope.value = 'other-viewer'; finish(true); await flush()
  expect(setUserFollow).not.toHaveBeenCalled()
  mounted.unmount()
})
