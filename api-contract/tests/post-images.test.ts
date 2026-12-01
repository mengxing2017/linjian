import { afterEach, expect, it, vi } from 'vitest'
import { setCsrf } from '../src/http/browser-client'
import { createClient } from '../src/http/client'
import { workspace } from '../src/modules/business/workspace-client'
import { postImageAssetIds } from '../src/modules/community'
import { createMediaClient } from '../src/modules/media'

afterEach(() => { setCsrf(''); vi.unstubAllGlobals() })
const school = '10000000-0000-0000-0000-000000000001'
const asset = '40000000-0000-0000-0000-000000000001'

it('keeps a browser file retry key and sends binary bytes with the shared CSRF credential', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ errors: [{ code: 'unavailable', detail: '请重试' }] }), { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ data: { type: 'media', id: asset, attributes: { url: `/api/v1/schools/${school}/media/${asset}` } } }), { headers: { 'content-type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetcher)
  setCsrf('image-csrf')
  const bytes = new Uint8Array([137, 80, 78, 71, 0, 255])
  const file = new File([bytes], 'photo.png', { type: 'image/png' })
  await expect(workspace.upload(school, file)).rejects.toMatchObject({ status: 503 })
  await workspace.upload(school, file)
  expect(fetcher.mock.calls[0][0]).toBe(fetcher.mock.calls[1][0])
  const request = fetcher.mock.calls[1][1]
  expect(new Uint8Array(request.body)).toEqual(bytes)
  expect(request.headers).toMatchObject({ 'Content-Type': 'application/octet-stream', 'X-CSRF-Token': 'image-csrf' })
  expect(request.credentials).toBe('same-origin')
})

it('assigns an upload-only timeout and retains server request IDs on errors', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 403, headers: { 'x-request-id': 'image-request' }, body: { errors: [{ code: 'forbidden', detail: '没有图片权限' }] } })
  await expect(createMediaClient(createClient(transport)).upload(school, new ArrayBuffer(1), 'post_image')).rejects.toMatchObject({ code: 'forbidden', meta: { request_id: 'image-request' } })
  expect(transport.mock.calls[0][0]).toMatchObject({ timeoutMs: 120000 })
  await expect(createClient(transport).requestResource('/api/v1/profile')).rejects.toMatchObject({ status: 403 })
  expect(transport.mock.calls[1][0]).toMatchObject({ timeoutMs: 15000 })
})

it('extracts only canonical same-school asset selections and refuses empty browser uploads', async () => {
  expect(postImageAssetIds(school, [`/api/v1/schools/${school}/media/${asset}`])).toEqual([asset])
  for (const source of [`/api/v1/schools/other/media/${asset}`, `https://external.test/${asset}`, `/api/v1/schools/${school}/media/${asset}?variant=feed`])
    expect(() => postImageAssetIds(school, [source])).toThrow('图片必须属于当前学校')
  await expect(workspace.upload(school, new File([], 'empty.png'))).rejects.toThrow('非空文件')
})
