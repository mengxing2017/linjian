import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createCommunityClient } from '../src/modules/community'

const fixture = JSON.parse(readFileSync(new URL('../fixtures/follows-search.json', import.meta.url), 'utf8'))
it('requests server search over the complete followed collection and reads the shared fixture', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture })
  const api = createCommunityClient(createClient(transport))
  const query = '远端作者 ABC%_.*😀'
  expect(await api.follows('school', `  ${query}  `)).toEqual([
    { id: fixture.data[0].id, display_name: query },
  ])
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'GET', path: `/api/v1/schools/school/follows?search=${encodeURIComponent(query)}` }))
  await api.follows('school')
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({ path: '/api/v1/schools/school/follows' }))
  transport.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: [] } })
  expect(await api.follows('school', 'missing')).toEqual([])
  expect(() => api.follows('school', '😀'.repeat(101))).toThrow('搜索关键词最多 100 字')
})
