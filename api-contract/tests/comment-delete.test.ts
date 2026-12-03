import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { workspace } from '../src/modules/business'
import { setCsrf } from '../src/http'

afterEach(() => { vi.unstubAllGlobals(); setCsrf('') })

it('deletes a school comment with its revision and browser CSRF token', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ data: null }, { headers: { 'content-type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetch)
  setCsrf('comment-csrf')
  await expect(workspace.deleteComment('school-1', { id: 'comment-1', revision: 7 })).resolves.toBeNull()
  const [url, options] = fetch.mock.calls[0]
  expect(url).toBe('/api/v1/schools/school-1/comments/comment-1')
  expect(options.method).toBe('DELETE')
  expect(options.headers['X-CSRF-Token']).toBe('comment-csrf')
  const input = JSON.parse(readFileSync(new URL('../fixtures/comment-delete-input.json', import.meta.url), 'utf8'))
  expect(JSON.parse(options.body)).toEqual(input)
})
