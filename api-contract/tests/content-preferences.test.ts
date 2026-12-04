import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { ContentHiddenError, createCommunityClient, isContentHidden } from '../src/modules/community'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
const school = '11111111-1111-4111-8111-111111111111'
const post = '22222222-2222-4222-8222-222222222222'
const target = '33333333-3333-4333-8333-333333333333'
function setup(body: unknown) {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  return { transport, api: createCommunityClient(createClient(transport)) }
}

it('sets an explicit, idempotent preference and cancels without sending a toggle', async () => {
  const { api, transport } = setup(fixture('content-preference'))
  await api.setContentPreference(school, 'post', post, true)
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({
    path: `/api/v1/schools/${school}/posts/${post}/content-preference`, method: 'PUT',
    body: JSON.stringify({ data: { type: 'content-preferences', attributes: { disliked: true } } }),
  }))
  transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: null } })
  await api.setContentPreference(school, 'comment', target, false)
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ path: `/api/v1/schools/${school}/comments/${target}/content-preference`, method: 'DELETE', body: undefined }))
})

it('retains identity-only folded resources on all natural post lists', async () => {
  const { api } = setup(fixture('personally-hidden-post-list'))
  for (const read of [() => api.posts(school), () => api.postSummaries(school), () => api.userPosts(school, target), () => api.userLikedPosts(school, target)]) {
    const result = await read()
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({ id: post, state: 'personally_hidden', author_name: '林同学' })
    expect(result.items[0]).not.toHaveProperty('content')
  }
})

it('rejects content, interaction and scope leaks in folded list resources', async () => {
  for (const patch of [{ content: '正文' }, { title: '标题' }, { excerpt: '摘要' }, { content_segments: [] }, { images: [] }, { like_count: 0 }, { author_id: null }, { school_id: post }, { target_id: target }, { author_avatar_url: '/outside' }]) {
    const body = fixture('personally-hidden-post-list')
    Object.assign(body.data[0].attributes, patch)
    await expect(setup(body).api.postSummaries(school)).rejects.toMatchObject({ code: 'invalid_document' })
  }
  const masquerade = fixture('post-summaries')
  masquerade.data[0].attributes.state = 'personally_hidden'
  await expect(setup(masquerade).api.postSummaries(masquerade.data[0].attributes.school_id)).rejects.toMatchObject({ code: 'invalid_document' })
})

it('reads scoped state and a paged management list without content', async () => {
  const item = fixture('content-preference')
  const { api, transport } = setup(item)
  expect(await api.contentPreference(school, 'post', post)).toMatchObject({ target_id: post, disliked: true })
  transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: {
    data: [item.data], meta: { page: { number: 2, size: 30, has_more: false } },
  } })
  expect(await api.contentPreferences(school, 'post', 2)).toMatchObject({ items: [{ target_id: post }], page: { number: 2 } })
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ path: `/api/v1/schools/${school}/me/content-preferences?target_type=post&page[number]=2&page[size]=30` }))
})

it('represents a hidden post separately from an absent or forbidden post', async () => {
  const { api, transport } = setup(fixture('personally-hidden-post'))
  for (const read of [() => api.post(school, post), () => api.interactionState(school, post), () => api.commentContext(school, post, target)]) {
    await expect(read()).rejects.toMatchObject({ code: 'personally_hidden', schoolId: school, targetType: 'post', targetId: post })
  }
  transport.mockResolvedValue({ status: 403, headers: {}, body: { errors: [{ code: 'forbidden', detail: '无权限' }] } })
  await expect(api.post(school, post)).rejects.toMatchObject({ status: 403, code: 'forbidden' })
  expect(isContentHidden(new ContentHiddenError(school, 'comment', target))).toBe(true)
  expect(isContentHidden({ code: 'personally_hidden' })).toBe(false)
})

it('reads the distinct hidden comment context without parent content', async () => {
  const hidden = fixture('personally-hidden-post')
  hidden.data.id = target
  Object.assign(hidden.data.attributes, { target_type: 'comment', target_id: target })
  await expect(setup(hidden).api.commentContext(school, post, target)).rejects.toMatchObject({ targetType: 'comment', targetId: target })
})

it('rejects hidden documents with leaked content, wrong scope, identity or target type', async () => {
  for (const patch of [ { content: '被屏蔽的正文' }, { author_name: '旧姓名' }, { image_previews: [] }, { school_id: post }, { target_id: target }, { target_type: 'comment' }, { state: 'available' } ]) {
    const body = fixture('personally-hidden-post')
    Object.assign(body.data.attributes, patch)
    await expect(setup(body).api.post(school, post)).rejects.toMatchObject({ code: 'invalid_document' })
  }
})

it('rejects unscoped, malformed or content-bearing preferences', async () => {
  for (const patch of [ { school_id: post }, { target_id: target }, { target_type: 'comment' }, { disliked: 'true' }, { content: '旧正文' }, { created_at: 'unknown' }, { available: 'yes' } ]) {
    const body = fixture('content-preference')
    Object.assign(body.data.attributes, patch)
    await expect(setup(body).api.contentPreference(school, 'post', post)).rejects.toMatchObject({ code: 'invalid_document' })
  }
  const inactive = fixture('content-preference')
  inactive.data.attributes.disliked = false
  await expect(setup({ data: [inactive.data] }).api.contentPreferences(school, 'post')).rejects.toMatchObject({ code: 'invalid_document' })
  await expect(setup({ data: [fixture('content-preference').data, fixture('content-preference').data] }).api.contentPreferences(school, 'post')).rejects.toMatchObject({ code: 'invalid_document' })
})

it('validates personally hidden roots and direct-parent references without text leaks', async () => {
  const body = fixture('comment-thread-personally-hidden')
  const item = body.data[0]
  const scope = item.attributes.school_id, postId = item.attributes.post_id
  const result = await setup(body).api.commentThreads(scope, postId)
  expect(result.items[0]).toMatchObject({ root: { state: 'personally_hidden', author_name: '张同学' }, root_state: 'personally_hidden', replies: [{ reply_context: { state: 'personally_hidden' } }] })
  for (const patch of [{ excerpt: '旧摘要' }, { author_name: '旧姓名' }, { id: postId }]) {
    const invalid = structuredClone(body)
    Object.assign(invalid.data[0].attributes.replies[0].reply_context, patch)
    await expect(setup(invalid).api.commentThreads(scope, postId)).rejects.toMatchObject({ code: 'invalid_document' })
  }
  const mismatch = structuredClone(body)
  mismatch.data[0].attributes.root_state = 'available'
  await expect(setup(mismatch).api.commentThreads(scope, postId)).rejects.toMatchObject({ code: 'invalid_document' })
})

it('keeps a separate expansion signal when only the reader’s pending replies remain', async () => {
  const body = fixture('comment-threads')
  const item = body.data[0]
  item.attributes.reply_count = 0
  item.attributes.has_more_replies = true
  item.attributes.replies[0].audit_status = 'pending'
  const { school_id: scope, post_id: postId } = item.attributes
  expect((await setup(body).api.commentThreads(scope, postId)).items[0]).toMatchObject({ reply_count: 0, has_more_replies: true })
  item.attributes.has_more_replies = 'true'
  await expect(setup(body).api.commentThreads(scope, postId)).rejects.toMatchObject({ code: 'invalid_document' })
})
