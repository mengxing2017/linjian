import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineComponent, h, nextTick, ref } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import { mergePageWindow } from '../src/shared/page-window'

afterEach(() => vi.unstubAllGlobals())
const school = '11111111-1111-4111-8111-111111111111'
const user = '22222222-2222-4222-8222-222222222222'
const target = '33333333-3333-4333-8333-333333333333'
const blank = defineComponent({ setup: () => () => h('view') })
async function flush() { for (let turn = 0; turn < 8; turn++) await nextTick() }
function setup(props: { school?: string; user?: string; initial?: string; cancelled?: boolean } = {}) {
  const item = { id: target, school_id: school, nickname: '林同学', avatar_url: null, avatar_version: null, following: true, followed_by: true, can_follow: true }
  const api = { userRelations: vi.fn().mockResolvedValue({ items: [item], page: { has_more: false } }) }
  const confirm = vi.fn().mockResolvedValue(true), openUserHome = vi.fn()
  const setUserFollow = vi.fn().mockResolvedValue({ viewer: { following: false, followed_by: true, can_follow: true } })
  const scope = { value: 'scope' }
  const screen = component(new URL('../src/pages/user/features/community/UserRelations.vue', import.meta.url), {
    './api': { communityApi: api }, '../identity/session': { session: { user: { id: user } } },
    '../school-context/context': { scopeKey: () => scope.value, schoolContext: { id: school }, requireSchool: async () => true, onScopeChange: () => vi.fn() },
    '../../shared/use-page': { confirm, handlePageError: () => '加载失败' },
    './user-home-navigation': { openUserHome, validCommunityUserId: () => true },
    './use-cancelled-home-scope': { useCancelledHomeScope: () => ({ available: ref(true), loading: ref(false), reset: vi.fn(), show: vi.fn() }) },
    './user-follow': { setUserFollow }, './post-invalidations': { invalidateFollow: vi.fn() },
    './CommunityUserAvatar.vue': { default: blank }, '../../shared/PageStatus.vue': { default: blank },
    '../../shared/PageWindow.vue': { default: blank }, '../../shared/page-window': { mergePageWindow },
  })
  return { mounted: mount(screen, { school, user, ...props }), api, confirm, openUserHome, setUserFollow, scope, item }
}
it('shows both relationship empty states without loading or mutating relations for a cancelled account', async () => {
  const { mounted, api, setUserFollow } = setup({ user: '', cancelled: true })
  await mounted.exposed.value.show(); await flush()
  expect(text(mounted.root)).toContain('还没有关注的人')
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '粉丝')[0]); await flush()
  expect(text(mounted.root)).toContain('还没有粉丝')
  await mounted.exposed.value.refresh(); await mounted.exposed.value.loadMore()
  expect(api.userRelations).not.toHaveBeenCalled()
  expect(setUserFollow).not.toHaveBeenCalled()
  mounted.unmount()
})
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
it('left-aligns the member identity and matches the homepage follow button appearance', () => {
  const source = readFileSync(new URL('../src/pages/user/features/community/UserRelations.vue', import.meta.url), 'utf8')
  const home = readFileSync(new URL('../src/pages/user/features/community/UserHome.vue', import.meta.url), 'utf8')
  expect(source.match(/\.member-button\s*\{([^}]+)\}/)?.[1]).toContain('justify-content: flex-start')
  const buttonRule = source.match(/\.relation-row \.follow-button\s*\{([^}]+)\}/)?.[1] ?? ''
  const homeRule = home.match(/\.relationship-button\s*\{([^}]+)\}/)?.[1] ?? ''
  expect(buttonRule).toContain('flex-shrink: 0')
  expect(buttonRule.replace('flex-shrink: 0;', '').trim()).toBe(homeRule.trim())
  expect(source.match(/\.relation-row \.follow-button\.followed\s*\{([^}]+)\}/)?.[1]).toBe(home.match(/\.relationship-button\.followed\s*\{([^}]+)\}/)?.[1])
})

it.each([
  [false, false, '关注'],
  [true, false, '已关注'],
  [true, true, '互相关注'],
])('renders the matching follow state for following=%s and followed_by=%s', async (following, followedBy, label) => {
  const { mounted, api, item } = setup()
  api.userRelations.mockResolvedValue({ items: [{ ...item, following, followed_by: followedBy }], page: { has_more: false } })
  await mounted.exposed.value.show(); await flush()
  const follow = findAll(mounted.root, node => node.type === 'button' && String(node.props.class).split(' ').includes('follow-button'))[0]
  expect(text(follow)).toBe(label)
  expect(String(follow.props.class).split(' ').includes('followed')).toBe(following)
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

it('uses underline tabs and keeps submitted nickname search across pagination and tabs until clear', async () => {
  const { mounted, api, item } = setup()
  api.userRelations.mockResolvedValue({ items: [item], page: { has_more: true } })
  await mounted.exposed.value.show(); await flush()
  expect(findAll(mounted.root, node => String(node.props.class).includes('selection-tabs-underline'))).toHaveLength(1)
  const input = findAll(mounted.root, node => node.type === 'input')[0]
  const write = (value: string) => (input.props.onInput as (event: unknown) => void)({ detail: { value } })
  write('  林  '); await flush()
  expect(api.userRelations).toHaveBeenCalledOnce()
  tap(findAll(mounted.root, node => node.props['aria-label'] === '搜索')[0]); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, user, 'following', 1, '林')
  write('未提交'); await flush()
  await mounted.exposed.value.loadMore(); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, user, 'following', 2, '林')
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '粉丝')[0]); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, user, 'followers', 1, '林')
  tap(findAll(mounted.root, node => node.props['aria-label'] === '清除搜索')[0]); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, user, 'followers', 1, '')
  expect(input.props.value).toBe('')
  expect(findAll(mounted.root, node => node.props['aria-label'] === '清除搜索')).toHaveLength(0)
  mounted.unmount()
})

it('preserves the target user and initial followers tab without reloading someone elses list on unfollow', async () => {
  const { mounted, api, setUserFollow } = setup({ user: target, initial: 'followers' })
  await mounted.exposed.value.show(); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, target, 'followers', 1, '')
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '互相关注')[0]); await flush()
  expect(setUserFollow).toHaveBeenCalledExactlyOnceWith(school, target, false)
  expect(api.userRelations).toHaveBeenCalledOnce()
  expect(findAll(mounted.root, node => node.type === 'button' && text(node) === '关注')).toHaveLength(2)
  mounted.unmount()
})

it('disables inline search during confirmation and discards an old response after tab switching', async () => {
  const { mounted, api, confirm, item } = setup()
  await mounted.exposed.value.show(); await flush()
  let finishConfirm!: (value: boolean) => void
  confirm.mockReturnValueOnce(new Promise(resolve => { finishConfirm = resolve }))
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '互相关注')[0]); await flush()
  const input = findAll(mounted.root, node => node.type === 'input')[0]
  expect(input.props.disabled).toBe(true)
  ;(input.props.onConfirm as () => void)()
  expect(api.userRelations).toHaveBeenCalledOnce()
  finishConfirm(false); await flush()
  expect(input.props.disabled).toBe(false)
  let finishSearch!: (value: unknown) => void
  api.userRelations.mockReturnValueOnce(new Promise(resolve => { finishSearch = resolve }))
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '林' } }); await flush()
  ;(input.props.onConfirm as () => void)(); await flush()
  expect(input.props.disabled).toBe(true)
  api.userRelations.mockResolvedValueOnce({ items: [], page: { has_more: false } })
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '粉丝')[0]); await flush()
  finishSearch({ items: [item], page: { has_more: false } }); await flush()
  expect(api.userRelations).toHaveBeenLastCalledWith(school, user, 'followers', 1, '林')
  expect(findAll(mounted.root, node => node.props['aria-label'] === '进入林同学的个人主页')).toHaveLength(0)
  expect(input.props.disabled).toBe(false)
  mounted.unmount()
})
