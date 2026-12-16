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

it.each(['post_image', 'feedback_evidence'] as const)('returns stored JPEG metadata for %s rather than source metadata', async purpose => {
  const filename = purpose === 'post_image' ? 'post-image-upload.json' : 'feedback-image-upload.json'
  const upload = JSON.parse(readFileSync(new URL(`../fixtures/${filename}`, import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: upload })
  const media = createMediaClient(createClient(transport))
  const bytes = new ArrayBuffer(2 * 1024 * 1024)
  const result = await media.upload(school, bytes, purpose, 'retry-key')
  expect(result).toMatchObject({ mime_type: 'image/jpeg', size_bytes: 786432, width: 1600, height: 1067 })
  expect(result.size_bytes).toBeLessThanOrEqual(1024 * 1024)
  expect(transport.mock.calls[0][0]).toMatchObject({ method: 'POST', path: `/api/v1/schools/${school}/media?purpose=${purpose}&key=retry-key`, headers: { 'Content-Type': 'application/octet-stream' } })
  expect(transport.mock.calls[0][0].body).toBe(bytes)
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
  expect(requestBinary).toHaveBeenCalledWith(path, undefined, undefined)
  expect(() => media.download('other', path)).toThrow('图片必须属于当前学校')
})

it('carries download scheduling metadata without changing the authorized resource URL', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: {}, body: new ArrayBuffer(1) })
  const media = createMediaClient(createClient(transport))
  const path = `/api/v1/schools/${school}/customer-images/service?revision=2`
  const controller = new AbortController()
  await media.download(school, path, controller.signal, undefined, 'interaction')
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({ path, signal: controller.signal, priority: 'interaction', binary: true }))
})

it('only downloads canonical revisioned home-entry images from the current school', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: {}, body: new ArrayBuffer(1) })
  const media = createMediaClient(createClient(transport))
  const base = `/api/v1/schools/${school}/home-entries/50000000-0000-0000-0000-000000000001/image`
  const path = `${base}?revision=2`
  const { signal } = new AbortController()
  await media.download(school, path, signal, 'feed', 'interaction')
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({ path, signal, priority: 'interaction', binary: true }))
  for (const invalid of [base, `${base}?revision=0`, `${base}?revision=-1`, `${base}?revision=2&revision=3`, `${base}?revision=9223372036854775808`, `${path}\n`, path.replace('/image?', '/resolve?'), path.replace('50000000-', 'x0000000-')]) {
    expect(() => media.download(school, invalid)).toThrow('快捷入口图片地址无效')
  }
  expect(() => media.download('other', path)).toThrow('图片必须属于当前学校')
  expect(transport).toHaveBeenCalledOnce()
})

it('downloads revisioned home popup images only from the current school', async () => {
  const asset = '50000000-0000-0000-0000-000000000001'
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: {}, body: new ArrayBuffer(1) })
  const media = createMediaClient(createClient(transport))
  const base = `/api/v1/schools/${school}/home-popup-images/${asset}`
  const path = `${base}?revision=2`
  await media.download(school, path, undefined, 'feed', 'visible')
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({ path, priority: 'visible', binary: true }))
  for (const invalid of [base, `${base}?revision=0`, `${base}?revision=9223372036854775808`, `${path}&revision=3`, `${path}\n`, path.replace(asset, 'invalid')]) {
    expect(() => media.download(school, invalid)).toThrow('弹窗图片地址无效')
  }
  expect(() => media.download('other', path)).toThrow('图片必须属于当前学校')
  expect(transport).toHaveBeenCalledOnce()
})
