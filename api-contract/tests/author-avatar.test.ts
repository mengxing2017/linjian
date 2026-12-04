import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createCommunityClient, isAuthorAvatarPath } from '../src/modules/community'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
const post = fixture('post-author-avatar')
const comments = fixture('comment-author-avatars')
const school = post.data.attributes.school_id
function setup(body: unknown) {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  return { transport, api: createCommunityClient(createClient(transport)) }
}

it('reads a content-scoped or default avatar with cancellation through the shared binary client', async () => {
  const bytes = new ArrayBuffer(8)
  const { api, transport } = setup(bytes)
  const signal = new AbortController().signal
  for (const path of [post.data.attributes.author_avatar_url, comments.data[0].attributes.replies[0].author_avatar_url]) {
    expect(await api.authorAvatar(path, signal)).toBe(bytes)
    expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ path, method: 'GET', binary: true, signal }))
  }
})

it('rejects arbitrary origins, assets, query parameters and malformed content paths before transport', () => {
  const { api, transport } = setup(new ArrayBuffer(1))
  const path = post.data.attributes.author_avatar_url
  for (const invalid of ['https://example.com/avatar.png', '//example.com/a', '/api/v1/miniapp/avatar-assets/123', path + '&token=secret', path.replace('/posts/', '/members/'), path.replace('?v=', '?asset='), '/api/v1/miniapp/default-avatar-assets/student-v1-31', path.replace('/author-avatar', '/%2e%2e/author-avatar')]) {
    expect(isAuthorAvatarPath(invalid)).toBe(false)
    expect(() => api.authorAvatar(invalid)).toThrow('社区头像地址无效')
  }
  expect(transport).not.toHaveBeenCalled()
})

it('preserves author avatar fields across full posts, summaries and nested comments', async () => {
  const item = await setup(post).api.post(school, post.data.id)
  expect(item.author_avatar_url).toBe(post.data.attributes.author_avatar_url)
  const summary = fixture('post-summaries')
  summary.data[0].attributes.author_avatar_url = `/api/v1/schools/${school}/posts/${summary.data[0].id}/author-avatar?v=${item.author_avatar_version}`
  summary.data[0].attributes.author_avatar_version = item.author_avatar_version
  expect((await setup(summary).api.postSummaries(school)).items[0].author_avatar_version).toBe(item.author_avatar_version)
  const result = await setup(comments).api.commentThreads(school, comments.data[0].attributes.post_id)
  expect(result.items[0].root?.author_avatar_version).toBe(item.author_avatar_version)
  expect(result.items[0].replies[0].author_avatar_version).toBe('student-v1-07')
})

it('rejects mismatched school, target, version, external URL and malformed avatar fields in projections', async () => {
  const path = post.data.attributes.author_avatar_url
  for (const patch of [
    { author_avatar_url: path.replace(school, '40000000-0000-0000-0000-000000000088') },
    { author_avatar_url: path.replace('/posts/', '/comments/') },
    { author_avatar_url: path.replace(post.data.id, '40000000-0000-0000-0000-000000000088') },
    { author_avatar_url: 'https://example.com/avatar.png' },
    { author_avatar_url: 3 }, { author_avatar_version: 1 },
    { author_avatar_version: 'student-v1-01' }, { author_avatar_url: null },
  ]) {
    const body = structuredClone(post)
    Object.assign(body.data.attributes, patch)
    await expect(setup(body).api.post(school, post.data.id)).rejects.toMatchObject({ code: 'invalid_document' })
  }
  const body = structuredClone(comments)
  body.data[0].attributes.replies[0].author_avatar_url = path
  await expect(setup(body).api.commentThreads(school, body.data[0].attributes.post_id)).rejects.toMatchObject({ code: 'invalid_document' })
})
