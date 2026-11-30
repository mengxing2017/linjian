import { afterEach, expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createCommunityClient } from '../src/modules/community/client'
import { workspace } from '../src/modules/business'

afterEach(() => vi.unstubAllGlobals())

it('deletes an author post using its version without the visibility compatibility payload', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: null } })
  const community = createCommunityClient(createClient(transport))
  expect(await community.remove('school a', { id: 'post a', revision: 3 })).toBeNull()
  expect(transport.mock.calls[0][0]).toMatchObject({ path: '/api/v1/schools/school%20a/posts/post%20a', method: 'DELETE', headers: { 'If-Match': '"3"' } })
  expect(transport.mock.calls[0][0].body).toBeUndefined()
  expect(community).not.toHaveProperty('feedback')
})

it('uses the same author deletion protocol in the web workspace', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: null }, { headers: { 'content-type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetch)
  expect(await workspace.deletePost('school', { id: 'post', revision: 4 })).toBeNull()
  expect(fetch.mock.calls[0][0]).toBe('/api/v1/schools/school/posts/post')
  expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'DELETE', headers: { 'If-Match': '"4"' } })
  expect(fetch.mock.calls[0][1].body).toBeUndefined()
})
