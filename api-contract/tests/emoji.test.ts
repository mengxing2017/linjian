import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createEmojiClient, isEmojiSegments, validEmojiFields } from '../src/modules/community'
import fixture from '../fixtures/emoji-preview.json'

it('previews raw input with the shared JSON:API fixture and supports cancellation', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture.response })
  const controller = new AbortController()
  const preview = createEmojiClient(createClient(transport))
  expect(await preview.preview(fixture.response.data.id, fixture.input, controller.signal)).toEqual(fixture.response.data.attributes.segments)
  expect(transport.mock.calls[0][0]).toMatchObject({ method: 'POST', path: `/api/v1/schools/${fixture.response.data.id}/emoji-previews`, signal: controller.signal })
  expect(JSON.parse(transport.mock.calls[0][0].body).data).toEqual({ type: 'emoji-previews', attributes: { content: fixture.input } })
})

it('rejects malformed fragments and wrong-school preview documents', async () => {
  expect(isEmojiSegments([{ type: 'emoji', id: '../../x', fallback: ':grinning:' }])).toBe(false)
  expect(isEmojiSegments([{ type: 'emoji', id: 'grinning', fallback: '😀' }])).toBe(false)
  expect(validEmojiFields({ replies: [{ content_segments: [{ type: 'html', text: '<img>' }] }] })).toBe(false)
  expect(validEmojiFields({ title: 'plain' })).toBe(true)
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: {}, body: fixture.response })
  await expect(createEmojiClient(createClient(transport)).preview('other-school', '😀')).rejects.toMatchObject({ code: 'invalid_document' })
})
