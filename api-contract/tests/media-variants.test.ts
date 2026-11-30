import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createMediaClient } from '../src/modules/media'

const fixture = JSON.parse(readFileSync(new URL('../fixtures/post-summaries.json', import.meta.url), 'utf8'))
const school = fixture.data[0].attributes.school_id

it('requests authenticated feed variants separately from originals', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: new ArrayBuffer(1) })
  const media = createMediaClient(createClient(transport))
  const path = `/api/v1/schools/${school}/media/40000000-0000-0000-0000-000000000002`
  await media.download(school, path, undefined, 'feed')
  expect(transport.mock.calls[0][0].path).toBe(`${path}?variant=feed`)
  await media.download(school, path)
  expect(transport.mock.calls[1][0].path).toBe(path)
  expect(() => media.download('other', path, undefined, 'feed')).toThrow('图片必须属于当前学校')
})
