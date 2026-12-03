import { expect, it } from 'vitest'
import { parseResponseBody, MAX_ERROR_BODY_BYTES } from '../src/shared/response-body'
const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer
it('decodes UTF-8 including characters spanning chunk boundaries and preserves HTTP failure data', () => {
  const value = { code: 'forbidden', message: '中'.repeat(1025) + '😀' }
  expect(parseResponseBody(encode(JSON.stringify(value)), 403, true)).toEqual(value)
})
it('refuses oversized error buffers before creating percent strings, preserving their status', () => {
  expect(() => parseResponseBody(new ArrayBuffer(MAX_ERROR_BODY_BYTES + 1), 403, true)).toThrow('响应过大')
  try { parseResponseBody('x'.repeat(MAX_ERROR_BODY_BYTES + 1), 500, false) }
  catch (cause) { expect(cause).toMatchObject({ status: 500, code: 'error_body_too_large' }) }
})
it('keeps successful image bytes untouched and rejects malformed JSON without fabricating empty lists', () => {
  const bytes = new ArrayBuffer(MAX_ERROR_BODY_BYTES + 1)
  expect(parseResponseBody(bytes, 200, true)).toBe(bytes)
  expect(parseResponseBody(encode('{bad'), 500, true)).toBeUndefined()
  expect(parseResponseBody(new Uint8Array([255]).buffer, 403, true)).toBeUndefined()
  expect(parseResponseBody('{bad', 200, false)).toBeUndefined()
})
