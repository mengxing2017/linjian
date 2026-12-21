import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createCommunityClient } from '../src/modules/community'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
const threads = fixture('comment-threads')
const context = fixture('comment-context')
const school = threads.data[0].attributes.school_id
const post = threads.data[0].attributes.post_id
const root = threads.data[0].id
const target = context.data.id
function setup(body: unknown) {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  return { transport, api: createCommunityClient(createClient(transport)) }
}

it('sets the desired comment like and validates the returned scope', async () => {
  const state = fixture('comment-like-state')
  const { api, transport } = setup(state)
  expect(await api.setCommentLike(school, post, root, true)).toEqual({ id: root, ...state.data.attributes })
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ path: `/api/v1/schools/${school}/comments/${root}/reactions/like`, method: 'PUT' }))
  await expect(api.setCommentLike(school, target, root, false)).rejects.toMatchObject({ code: 'invalid_document' })
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'DELETE' }))
  const malformed = structuredClone(threads)
  malformed.data[0].attributes.root.like_count = -1
  await expect(setup(malformed).api.commentThreads(school, post)).rejects.toMatchObject({ code: 'invalid_document' })
})

it('reads grouped roots and preserves direct reply context independently of pagination', async () => {
  const { api, transport } = setup(threads)
  const signal = new AbortController().signal
  const result = await api.commentThreads(school, post, 4, signal)
  expect(result.items[0]).toMatchObject({ id: root, reply_count: 1, replies: [{ parent_id: root, reply_context: { state: 'available', author_name: '李同学' } }] })
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({ path: `/api/v1/schools/${school}/posts/${post}/comment-threads?page[number]=4&page[size]=30`, signal }))
})

it('reads the bounded target window and independently paged replies', async () => {
  const { api, transport } = setup(context)
  expect(await api.commentContext(school, post, target)).toMatchObject({ root_id: root, target_id: target, replies: [{ id: target }], page: { number: 1, size: 30, has_more: false } })
  expect(transport.mock.calls[0][0].path).toBe(`/api/v1/schools/${school}/posts/${post}/comments/${target}/context`)
  transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('comment-replies') })
  expect((await api.commentReplies(school, root, 2)).items[0].id).toBe(target)
  expect(transport.mock.calls[1][0].path).toContain(`/comment-threads/${root}/replies?`)
})

it('keeps a placeholder root without leaking inaccessible parent text', async () => {
  const result = await setup(fixture('comment-thread-unavailable')).api.commentThreads(school, post)
  expect(result.items[0].root).toBeNull()
  expect(result.items[0].replies[0]).toMatchObject({ reply_context: { state: 'unavailable' } })
})

it('reads an anonymized public comment and its quote without unmasking a folded comment', async () => {
  const value = structuredClone(threads)
  const attributes = value.data[0].attributes
  const author = { author_id: null, author_name: '账号已注销', account_state: 'cancelled' }
  Object.assign(attributes.root, author)
  Object.assign(attributes.replies[0].reply_context, author)
  const result = await setup(value).api.commentThreads(school, post)
  expect(result.items[0].root).toMatchObject({ ...author, content: '图书馆周末几点关门？' })
  expect(result.items[0].replies[0]).toMatchObject({ reply_context: { ...author, excerpt: '图书馆周末几点关门？' } })
  attributes.root_state = 'personally_hidden'
  attributes.root = { ...author, id: root, school_id: school, post_id: post, root_id: root, parent_id: null,
    state: 'personally_hidden', target_id: root, target_type: 'comment' }
  attributes.replies[0].reply_context = { state: 'personally_hidden', id: root }
  const folded = await setup(value).api.commentThreads(school, post)
  expect(folded.items[0].root).toMatchObject({ ...author, state: 'personally_hidden' })
  expect(folded.items[0].root).not.toHaveProperty('content')
})

it('rejects wrong scope, parent context, roots and malformed previews', async () => {
  const invalid = [
    (v: typeof threads) => { v.data[0].attributes.school_id = post },
    (v: typeof threads) => { v.data[0].attributes.root.id = target },
    (v: typeof threads) => { v.data[0].attributes.replies[0].reply_context.id = target },
    (v: typeof threads) => { v.data[0].attributes.replies[0].reply_context.excerpt = '长'.repeat(81) },
    (v: typeof threads) => { v.data[0].attributes.reply_count = -1 },
    (v: typeof threads) => { v.data[0].attributes.replies.push(v.data[0].attributes.replies[0]) },
    (v: typeof threads) => { v.data[0].attributes.replies[0].reply_context = { state: 'unavailable', author_name: '秘密' } },
  ]
  for (const change of invalid) {
    const value = structuredClone(threads)
    change(value)
    await expect(setup(value).api.commentThreads(school, post)).rejects.toMatchObject({ code: 'invalid_document' })
  }
})

it('rejects a target outside the returned context, wrong root or invalid paging', async () => {
  for (const patch of [{ target_id: root }, { root_id: target }, { replies: [] }, { page: { number: 0, size: 30, has_more: false } }]) {
    const value = structuredClone(context)
    Object.assign(value.data.attributes, patch)
    await expect(setup(value).api.commentContext(school, post, target)).rejects.toMatchObject({ code: 'invalid_document' })
  }
})

it('rejects duplicate threads and self-replies and preserves HTTP permission failures', async () => {
  const duplicate = structuredClone(threads)
  duplicate.data.push(duplicate.data[0])
  await expect(setup(duplicate).api.commentThreads(school, post)).rejects.toMatchObject({ code: 'invalid_document' })
  const self = fixture('comment-replies')
  self.data[0].attributes.parent_id = self.data[0].id
  self.data[0].attributes.reply_context.id = self.data[0].id
  await expect(setup(self).api.commentReplies(school, root)).rejects.toMatchObject({ code: 'invalid_document' })
  const { api, transport } = setup(threads)
  transport.mockResolvedValue({ status: 403, headers: {}, body: { errors: [{ code: 'forbidden', detail: '无权限' }] } })
  await expect(api.commentThreads(school, post)).rejects.toMatchObject({ status: 403 })
  const abort = new AbortController()
  abort.abort()
  await expect(api.commentContext(school, post, target, abort.signal)).rejects.toMatchObject({ code: 'cancelled' })
})
