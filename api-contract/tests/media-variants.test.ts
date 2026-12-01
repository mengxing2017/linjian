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

it('returns the stored JPEG metadata rather than the uploaded source metadata', async () => {
  const upload = JSON.parse(readFileSync(new URL('../fixtures/post-image-upload.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: upload })
  const media = createMediaClient(createClient(transport))
  const result = await media.upload(school, new ArrayBuffer(2 * 1024 * 1024), 'post_image', 'retry-key')
  expect(result).toMatchObject({ mime_type: 'image/jpeg', size_bytes: 786432, width: 2048, height: 1365 })
  expect(result.size_bytes).toBeLessThanOrEqual(1024 * 1024)
  expect(transport.mock.calls[0][0]).toMatchObject({ method: 'POST', path: `/api/v1/schools/${school}/media?purpose=post_image&key=retry-key` })
})

it('refuses empty and oversized binary uploads before transport, but accepts exactly 5 MiB', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: { type: 'media', id: 'asset', attributes: {} } } })
  const media = createMediaClient(createClient(transport))
  await expect(media.upload(school, new ArrayBuffer(0), 'post_image')).rejects.toThrow('非空文件')
  await expect(media.upload(school, new ArrayBuffer(5 * 1024 * 1024 + 1), 'post_image')).rejects.toThrow('5 MiB')
  expect(transport).not.toHaveBeenCalled()
  await media.upload(school, new ArrayBuffer(5 * 1024 * 1024), 'post_image')
  expect(transport).toHaveBeenCalledOnce()
})

it('downloads operational artwork only inside the current school', async () => {
  const requestBinary = vi.fn().mockResolvedValue(new ArrayBuffer(0))
  const client = createClient(vi.fn())
  client.requestBinary = requestBinary
  const media = createMediaClient(client)
  const asset = '50000000-0000-0000-0000-000000000001'
  const path = `/api/v1/schools/school/operation-media/${asset}`
  await media.download('school', path)
  expect(requestBinary).toHaveBeenCalledWith(path, undefined)
  expect(() => media.download('other', path)).toThrow('图片必须属于当前学校')
})
