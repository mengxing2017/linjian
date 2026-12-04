import { beforeEach, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createPostListActions } from '../src/features/community/use-post-list-actions'
import { clearPostInvalidations, maskPostList, isPostHidden, mergePostState, postStateVersion, publishPostState } from '../src/features/community/post-invalidations'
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
  expect(posts.value.map(item => item.id)).toEqual(['one', 'two'])
  expect(posts.value[0]).toMatchObject({ state: 'personally_hidden' })
  expect(posts.value[0]).not.toHaveProperty('like_count')
  expect(maskPostList('session:user', 'school', [original])[0]).toMatchObject({ state: 'personally_hidden' })
  expect(maskPostList('other:user', 'school', [original])).toEqual([original])
  await actions.restore(posts.value[0])
  expect(api.setContentPreference).toHaveBeenLastCalledWith('school', 'post', 'one', false)
  expect(isPostHidden('session:user', 'school', 'one')).toBe(false)
  expect(posts.value[0]).not.toHaveProperty('state')
  expect(api.post).toHaveBeenCalledExactlyOnceWith('school', 'one')
})
it('reconciles an uncertain dislike result with a read rather than reversing the write', async () => {
  const { posts, api, actions } = setup()
  api.setContentPreference.mockRejectedValueOnce({ status: 0 })
  await actions.dislike(posts.value[0])
  expect(api.contentPreference).toHaveBeenCalledExactlyOnceWith('school', 'post', 'one')
  expect(api.setContentPreference).toHaveBeenCalledTimes(1)
  expect(posts.value.map(item => item.id)).toEqual(['one', 'two'])
  expect(posts.value[0]).toMatchObject({ state: 'personally_hidden' })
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

it('keeps author-only metadata on an unresolved write and retries the same intent', async () => {
  const { posts, api, actions } = setup()
  Object.assign(posts.value[0], { author_id: 'author', author_name: '同学', content: '不能再次展示的正文', images: ['private.jpg'] })
  api.setContentPreference.mockRejectedValueOnce({ status: 0 })
  api.contentPreference.mockRejectedValueOnce({ status: 503 })
  await actions.dislike(posts.value[0])
  expect(posts.value[0]).toMatchObject({ id: 'one', author_name: '同学', state: 'personally_hidden' })
  expect(posts.value[0]).not.toHaveProperty('content')
  expect(posts.value[0]).not.toHaveProperty('images')
  expect(actions.unconfirmed.value).toEqual(['one'])
  actions.reset()
  actions.loaded(['one'])
  expect(actions.unconfirmed.value).toEqual(['one'])
  expect(actions.errors.value.one).toContain('待确认')
  await actions.retry(posts.value[0])
  expect(api.setContentPreference).toHaveBeenLastCalledWith('school', 'post', 'one', true)
  expect(actions.unconfirmed.value).toEqual([])
})

it('keeps the folded item when restoring succeeds but the fresh content read fails', async () => {
  const { posts, api, actions } = setup()
  await actions.dislike(posts.value[0])
  api.post.mockRejectedValueOnce({ status: 503 })
  await actions.restore(posts.value[0])
  expect(posts.value[0]).toMatchObject({ state: 'personally_hidden' })
  expect(actions.errors.value.one).toContain('刷新失败')
  await actions.retry(posts.value[0])
  expect(api.setContentPreference).toHaveBeenLastCalledWith('school', 'post', 'one', false)
  expect(posts.value[0]).not.toHaveProperty('state')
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
