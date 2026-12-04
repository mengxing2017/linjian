import { beforeEach, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createPostListActions } from '../src/features/community/use-post-list-actions'
import { clearPostInvalidations, filterVisiblePosts, isPostHidden, mergePostState, postStateVersion, publishPostState } from '../src/features/community/post-invalidations'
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
  const api = { setContentPreference: vi.fn().mockResolvedValue(undefined), contentPreference: vi.fn().mockResolvedValue({ disliked: true }), react: vi.fn().mockResolvedValue(undefined), interactionState: vi.fn(async (_school, id) => state(id, true)) }
  const beforePublicAction = vi.fn().mockResolvedValue(true)
  const actions = createPostListActions({ readable, api, posts, scope: () => scope, school: () => 'school', visible: () => visible, beforePublicAction, failure: () => '请求失败' })
  return { posts, api, beforePublicAction, actions, setScope: (value: string) => { scope = value }, hide: () => { visible = false } }
}
beforeEach(clearPostInvalidations)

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

it('persists dislike without public verification and prevents stale list content returning until undo', async () => {
  const { posts, api, actions, beforePublicAction } = setup()
  const original = posts.value[0]
  await actions.dislike(original)
  expect(api.setContentPreference).toHaveBeenCalledExactlyOnceWith('school', 'post', 'one', true)
  expect(beforePublicAction).not.toHaveBeenCalled()
  expect(posts.value.map(item => item.id)).toEqual(['two'])
  expect(filterVisiblePosts('session:user', 'school', [original])).toEqual([])
  expect(filterVisiblePosts('other:user', 'school', [original])).toEqual([original])
  expect(actions.lastDisliked.value?.id).toBe('one')
  await actions.undoDislike()
  expect(api.setContentPreference).toHaveBeenLastCalledWith('school', 'post', 'one', false)
  expect(isPostHidden('session:user', 'school', 'one')).toBe(false)
  expect(actions.lastDisliked.value).toBeUndefined()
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
  const pending = deferred<void>()
  api.setContentPreference.mockReturnValueOnce(pending.promise)
  const action = actions.dislike(posts.value[0])
  setScope('other:user'); actions.reset()
  pending.resolve()
  await action
  expect(posts.value).toHaveLength(2)
  expect(actions.lastDisliked.value).toBeUndefined()
  expect(isPostHidden('other:user', 'school', 'one')).toBe(false)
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
