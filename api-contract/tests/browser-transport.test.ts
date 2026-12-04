import { afterEach, expect, it, vi } from 'vitest'
import { sendBrowser } from '../src/http/browser-transport'
import { product } from '../src/modules/product-workflows/default-client'
import artwork from '../fixtures/resource-artwork.json'

const request = { path: '/api/v1/platform/resource-artwork', method: 'POST', headers: {} }
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

it('sends the complete contact QR binary body through the production browser client', async () => {
  const bytes = new Uint8Array(50468)
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10])
  let received: Request | undefined
  vi.stubGlobal('fetch', vi.fn((path: string, init: RequestInit) => {
    received = new Request(`https://linjian.test${path}`, init)
    return Promise.resolve(new Response(JSON.stringify({ data: artwork.data[0] }), {
      status: 200,
      headers: { 'Content-Type': 'application/vnd.api+json' },
    }))
  }))
  const result = await product.artwork.upload(undefined, bytes.buffer, undefined, 'customer_contact_qr')
  expect(received?.url).toBe('https://linjian.test/api/v1/platform/resource-artwork?usage=customer_contact_qr')
  expect(received?.method).toBe('POST')
  expect(received?.headers.get('Content-Type')).toBe('application/octet-stream')
  expect(new Uint8Array(await received!.arrayBuffer())).toEqual(bytes)
  expect(result.id).toBe(artwork.data[0].id)
})

it('returns a complete 200 response', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"data":null}', { status: 200 })))
  expect(await sendBrowser(request)).toMatchObject({ status: 200, body: { data: null } })
})

it('classifies network failures', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
  await expect(sendBrowser(request)).rejects.toMatchObject({ code: 'network_error' })
})

it.each(['timeout', 'cancelled'])('distinguishes %s and cleans up the timer', async code => {
  vi.useFakeTimers()
  const controller = new AbortController()
  vi.stubGlobal('fetch', vi.fn((_path, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
  })))
  const result = expect(sendBrowser({ ...request, signal: controller.signal, timeoutMs: 10 })).rejects.toMatchObject({ code })
  if (code === 'timeout') await vi.advanceTimersByTimeAsync(10)
  else controller.abort()
  await result
  expect(vi.getTimerCount()).toBe(0)
})

it('does not swallow a response body connection failure after 200', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200, ok: true, json: () => Promise.reject(new TypeError('terminated')) }))
  await expect(sendBrowser(request)).rejects.toMatchObject({ code: 'network_error' })
})

it('leaves invalid JSON to protocol validation', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('invalid', { status: 200 })))
  expect(await sendBrowser(request)).toMatchObject({ status: 200, body: undefined })
})
