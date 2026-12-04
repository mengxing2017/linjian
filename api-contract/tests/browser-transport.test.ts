import { afterEach, expect, it, vi } from 'vitest'
import { sendBrowser } from '../src/http/browser-transport'

const request = { path: '/api/v1/platform/resource-artwork', method: 'POST', headers: {} }
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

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
