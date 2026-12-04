import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { writeDocument } from '../src/http/protocol'
import { createCommunityClient } from '../src/modules/community'
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
it('uses an identified JSON:API audience command without sending content', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('post-author-only') })
  const api = createCommunityClient(createClient(transport))
  await api.setAudience('school', 'post', { audience: 'author_only', revision: 3 })
  const request = transport.mock.calls[0]![0]
  expect(request.method).toBe('PATCH')
  expect(request.path).toBe('/api/v1/schools/school/posts/post/audience')
  expect(JSON.parse(request.body)).toEqual({ data: { type: 'post-audience-settings', id: 'post', attributes: { audience: 'author_only', revision: 3 } } })
  expect(writeDocument(request.path, { id: 'post', audience: 'public', revision: 4 }).data.type).toBe('post-audience-settings')
})
it('retains legacy omitted fields but rejects unknown audience on protected reads', async () => {
  for (const name of ['post-community', 'post-author-only', 'post-author-only-pending', 'post-author-only-hidden']) {
    const doc = fixture(name)
    // These fixtures intentionally cover full content; counters are supplied by the read adapter.
    doc.data.attributes.like_count = 0
    doc.data.attributes.comment_count = 0
    const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: doc })
    const api = createCommunityClient(createClient(transport))
    await expect(api.post(doc.data.attributes.school_id, doc.data.id)).resolves.toMatchObject({ id: doc.data.id })
    doc.data.attributes.audience = 'friends'
    await expect(api.post(doc.data.attributes.school_id, doc.data.id)).rejects.toMatchObject({ code: 'invalid_document' })
  }
})
