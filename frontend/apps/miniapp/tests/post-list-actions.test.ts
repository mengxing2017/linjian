import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createPostListActions } from '../src/features/community/use-post-list-actions'
import { clearPostInvalidations, maskPostList, isPostHidden, markPostHidden, mergePostState, postStateVersion, publishPostState } from '../src/features/community/post-invalidations'
import { foldedPost } from '../src/features/community/api'
import type { CommunityPost, PostInteractionState } from '../src/features/community/api'

function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>(done => { resolve = done })
  return { promise, resolve }
}
function state(id = 'one', liked = false): PostInteractionState {
  return { id, school_id: 'school', audit_status: 'approved', visibility: 'visible', like_count: liked ? 1 : 0, comment_count: 0, liked, collected: false, author_followed: false, can_interact: true, can_share: true }
}
function setup(readable?: (post: CommunityPost) => boolean) {
  const posts = shallowRef([state('one'), state('two')] as CommunityPost[])
  let scope = 'session:user', visible = true
  const api = { post: vi.fn(async (_school, id) => ({ ...state(id), audience: 'public' } as CommunityPost)), setContentPreference: vi.fn().mockResolvedValue(undefined), contentPreference: vi.fn().mockResolvedValue({ disliked: true }), react: vi.fn().mockResolvedValue(undefined), interactionState: vi.fn(async (_school, id) => state(id, true)) }
  const beforePublicAction = vi.fn().mockResolvedValue(true)
  const actions = createPostListActions({ readable, api, posts, scope: () => scope, school: () => 'school', visible: () => visible, beforePublicAction, failure: () => '请求失败' })
  return { posts, api, beforePublicAction, actions, setScope: (value: string) => { scope = value }, hide: () => { visible = false } }
}
beforeEach(clearPostInvalidations)
afterEach(() => vi.unstubAllGlobals())

it.each([false, true])('reads the current collection state and toggles it when collected=%s', async collected => {
  const { posts, api, actions, beforePublicAction } = setup()
  Object.assign(posts.value[0], { author_id: 'other' })
  const showActionSheet = vi.fn().mockResolvedValue({ tapIndex: 0 })
  vi.stubGlobal('uni', { showActionSheet })
  api.interactionState.mockResolvedValueOnce({ ...state(), collected }).mockResolvedValueOnce({ ...state(), collected: !collected })
  await actions.more(posts.value[0], 'user')
  expect(showActionSheet).toHaveBeenCalledWith({ itemList: [collected ? '取消收藏' : '收藏', '不感兴趣（屏蔽这条帖子，仅对你生效）'] })
  expect(api.react).toHaveBeenCalledExactlyOnceWith('school', 'one', 'collect', !collected)
  expect(posts.value[0].collected).toBe(!collected)
  expect(beforePublicAction).not.toHaveBeenCalled()
})

it('does not apply a menu selection after the account changes', async () => {
  const { posts, api, actions, setScope } = setup()
  const choice = deferred<{ tapIndex: number }>()
  vi.stubGlobal('uni', { showActionSheet: vi.fn().mockReturnValue(choice.promise) })
  const request = actions.more(posts.value[0], 'user')
  await vi.waitFor(() => expect(uni.showActionSheet).toHaveBeenCalledOnce())
  setScope('other:user'); actions.reset(); choice.resolve({ tapIndex: 0 })
  await request
  expect(api.react).not.toHaveBeenCalled()
})

it('keeps collection writes disabled until an uncertain result is checked', async () => {
  const { posts, api, actions } = setup()
  vi.stubGlobal('uni', { showActionSheet: vi.fn().mockResolvedValue({ tapIndex: 0 }) })
  api.react.mockRejectedValueOnce({ status: 0 })
  await actions.more(posts.value[0], 'user')
  expect(actions.errors.value.one).toContain('结果待确认')
  await actions.retry(posts.value[0])
  expect(api.react).toHaveBeenCalledOnce()
  expect(posts.value[0].can_interact).toBe(true)
})

it('serializes each post but allows independent posts and only updates after server confirmation', async () => {
  const { posts, api, actions } = setup()
  const pending = deferred<void>()
  api.react.mockReturnValueOnce(pending.promise)
  const original = posts.value[0]
  const first = actions.like(original)
  await actions.like(original)
  await actions.like(posts.value[1])
  expect(api.react).toHaveBeenCalledTimes(2)
  expect(posts.value[0].liked).toBe(false)
  expect(posts.value[1].liked).toBe(true)
  expect(actions.pending.value).toEqual(['one'])
  pending.resolve()
  await first
  expect(posts.value[0].liked).toBe(true)
  expect(actions.pending.value).toEqual([])
})
it('does not require a new public-action check to remove a like', async () => {
  const { posts, api, beforePublicAction, actions } = setup()
  posts.value[0].liked = true
  await actions.like(posts.value[0])
  expect(api.react).toHaveBeenCalledWith('school', 'one', 'like', false)
  expect(beforePublicAction).not.toHaveBeenCalled()
})
it('keeps unknown write results disabled until an explicit read-only retry', async () => {
  const { posts, api, actions } = setup()
  api.react.mockRejectedValueOnce({ status: 0 })
  await actions.like(posts.value[0])
  expect(actions.errors.value.one).toContain('结果待确认')
  expect(posts.value[0].can_interact).toBe(false)
  await actions.like(posts.value[0])
  expect(api.react).toHaveBeenCalledOnce()
  await actions.retry(posts.value[0])
  expect(api.react).toHaveBeenCalledOnce()
  expect(posts.value[0].liked).toBe(true)
  expect(posts.value[0].can_interact).toBe(true)
  expect(actions.errors.value.one).toBe('')
})
it('ignores completion after session or school invalidation', async () => {
  const { posts, api, actions, setScope } = setup()
  const pending = deferred<PostInteractionState>()
  api.interactionState.mockReturnValueOnce(pending.promise)
  const request = actions.like(posts.value[0])
  await vi.waitFor(() => expect(api.interactionState).toHaveBeenCalledOnce())
  setScope('different:user')
  actions.reset()
  pending.resolve(state('one', true))
  await request
  expect(posts.value[0].liked).toBe(false)
  expect(actions.pending.value).toEqual([])
})
it('does not overwrite newer cross-page state with a late list response', () => {
  const started = postStateVersion()
  publishPostState('session:user', state('one', true))
  expect(mergePostState('session:user', state(), started).liked).toBe(true)
  expect(mergePostState('other:user', state(), started).liked).toBe(false)
  expect(mergePostState('session:user', state(), postStateVersion()).liked).toBe(false)
})
it('does not write when verification is cancelled or a page is hidden', async () => {
  const { posts, api, actions, beforePublicAction, hide } = setup()
  beforePublicAction.mockResolvedValueOnce(false)
  await actions.like(posts.value[0])
  hide()
  await actions.like(posts.value[1])
  expect(api.react).not.toHaveBeenCalled()
  expect(actions.pending.value).toEqual([])
})

it('silently removes disliked posts and filters stale or server-folded list responses', async () => {
  const { posts, api, actions, beforePublicAction } = setup()
  const original = posts.value[0]
  await actions.dislike(original)
  expect(api.setContentPreference).toHaveBeenCalledExactlyOnceWith('school', 'post', 'one', true)
  expect(beforePublicAction).not.toHaveBeenCalled()
  expect(posts.value.map(item => item.id)).toEqual(['two'])
  expect(maskPostList('session:user', 'school', [original])).toEqual([])
  expect(maskPostList('other:user', 'school', [foldedPost(original)])).toEqual([])
  expect(maskPostList('other:user', 'school', [original])).toEqual([original])
  markPostHidden('session:user', 'school', 'one', false)
  expect(isPostHidden('session:user', 'school', 'one')).toBe(false)
  expect(maskPostList('session:user', 'school', [original])).toEqual([original])
  expect(api.post).not.toHaveBeenCalled()
})
it('reconciles an uncertain dislike result with a read rather than reversing the write', async () => {
  const { posts, api, actions } = setup()
  api.setContentPreference.mockRejectedValueOnce({ status: 0 })
  await actions.dislike(posts.value[0])
  expect(api.contentPreference).toHaveBeenCalledExactlyOnceWith('school', 'post', 'one')
  expect(api.setContentPreference).toHaveBeenCalledTimes(1)
  expect(posts.value.map(item => item.id)).toEqual(['two'])
})
it('keeps content on a failed preference write and ignores old-account completion', async () => {
  const { posts, api, actions, setScope } = setup()
  api.setContentPreference.mockRejectedValueOnce(new Error('断网'))
  await actions.dislike(posts.value[0])
  expect(posts.value).toHaveLength(2)
  expect(actions.errors.value.one).toBe('请求失败')
  api.setContentPreference.mockRejectedValueOnce({ status: 404 })
  await actions.dislike(posts.value[0])
  expect(posts.value.map(item => item.id)).toEqual(['two'])
  posts.value = [state('one'), state('two')] as CommunityPost[]
  const pending = deferred<void>()
  api.setContentPreference.mockReturnValueOnce(pending.promise)
  const action = actions.dislike(posts.value[0])
  setScope('other:user'); actions.reset()
  pending.resolve()
  await action
  expect(posts.value).toHaveLength(2)
  expect(isPostHidden('other:user', 'school', 'one')).toBe(false)
})

it('does not retain author metadata or a review card after an unresolved dislike', async () => {
  const { posts, api, actions } = setup()
  Object.assign(posts.value[0], { author_id: 'author', author_name: '同学', content: '不能再次展示的正文', images: ['private.jpg'] })
  const original = posts.value[0]
  api.setContentPreference.mockRejectedValueOnce({ status: 0 })
  api.contentPreference.mockRejectedValueOnce({ status: 503 })
  await actions.dislike(posts.value[0])
  expect(posts.value.map(item => item.id)).toEqual(['two'])
  expect(maskPostList('session:user', 'school', [original])).toEqual([])
  expect(actions.unconfirmed.value).toEqual(['one'])
  actions.reset()
  actions.loaded(['one'])
  expect(actions.unconfirmed.value).toEqual(['one'])
  expect(actions.errors.value.one).toContain('待确认')
  await actions.retry(original)
  expect(api.setContentPreference).toHaveBeenCalledOnce()
})

it('does not restore a removed post through a stale aggregate-list action', async () => {
  const { posts, api, actions } = setup()
  const original = posts.value[0]
  await actions.dislike(original)
  await actions.restore(original)
  expect(api.setContentPreference).toHaveBeenCalledExactlyOnceWith('school', 'post', 'one', true)
  expect(api.post).not.toHaveBeenCalled()
  expect(posts.value.map(item => item.id)).toEqual(['two'])
})

it.each(['like', 'retry'] as const)('removes a newly rejected post from public lists after %s synchronization', async action => {
  const { posts, api, actions } = setup()
  api.interactionState.mockResolvedValueOnce({ ...state('one'), audit_status: 'rejected', can_interact: false, can_share: false })
  await actions[action](posts.value[0])
  expect(posts.value.map(post => post.id)).toEqual(['two'])
})

it('retains a nonpublic post when the list explicitly permits the author own scope', async () => {
  const { posts, api, actions } = setup(post => post.visibility !== 'deleted')
  api.interactionState.mockResolvedValueOnce({ ...state('one'), audit_status: 'rejected', can_interact: false, can_share: false })
  await actions.retry(posts.value[0])
  expect(posts.value[0].audit_status).toBe('rejected')
  expect(posts.value[0].can_interact).toBe(false)
})
