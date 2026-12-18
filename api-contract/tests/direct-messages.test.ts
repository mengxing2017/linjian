import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createDirectMessagesClient, normalizeMessageText, readConversation } from '../src/modules/direct-messages'
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
function setup(body: unknown) {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  return { transport, api: createDirectMessagesClient(createClient(transport)) }
}
it('reads the availability fixture and writes moderation and settings resource types', async () => {
  const availability = fixture('direct-message-availability')
  expect(await setup(availability).api.availability()).toMatchObject({ enabled: false, revision: 1 })
  const { api, transport } = setup({ data: { type: 'direct-message-settings', id: availability.data.id, attributes: { enabled: false, revision: 1, include_prior_history: false, changed_at: '2026-12-18T00:00:00Z' } } })
  await api.setSettings({ enabled: false, revision: 0 })
  expect(JSON.parse(transport.mock.lastCall![0].body).data.type).toBe('direct-message-settings')
  transport.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: { type: 'direct-message-moderation-views', id: availability.data.id, attributes: { review_id: availability.data.id, messages: [], next_before_seq: null } } } })
  await api.moderationView('school', 'conversation', { reason: '核查报告' })
  expect(transport.mock.lastCall![0].path).toBe('/api/v1/schools/school/direct-message-moderation/conversations/conversation/view')
  expect(JSON.parse(transport.mock.lastCall![0].body).data.type).toBe('direct-message-moderation-views')
})
it('reads moderation participant projections and forwards nickname and pagination filters', async () => {
  const body = fixture('direct-message-moderation-conversations')
  const { api, transport } = setup(body)
  const page = await api.moderationList(undefined, { participant_keyword: '林晓' }, 'next')
  expect(page.items[0].participants).toEqual(body.data[0].attributes.participants)
  const request = new URL(transport.mock.lastCall![0].path, 'https://example.test')
  expect(Object.fromEntries(request.searchParams)).toEqual({ participant_keyword: '林晓', 'page[after]': 'next' })
  const view = fixture('direct-message-moderation-view')
  const timeline = await setup(view).api.moderationView(undefined, page.items[0].id, { reason: '核查报告' })
  expect(timeline).toMatchObject(view.data.attributes)
  view.data.attributes.participants.pop()
  await expect(setup(view).api.moderationView(undefined, page.items[0].id, { reason: '核查报告' })).rejects.toMatchObject({ code: 'invalid_document' })
})
it('uses plain Unicode text and rejects empty, controls, unpaired surrogates and over-limit drafts', () => {
  expect(normalizeMessageText(' 你好\r\n😀 ')).toBe('你好\n😀')
  expect(normalizeMessageText('😀'.repeat(1000))).toBe('😀'.repeat(1000))
  expect(normalizeMessageText('<img src=x>')).toBe('<img src=x>')
  for (const text of [' ', '\0', 'a\rb', '\u007f', '\ud800', '😀'.repeat(1001)]) expect(() => normalizeMessageText(text)).toThrow()
})
it('reads moderator identities and grants and forwards filters, cursor and access errors', async () => {
  const fixturePage = fixture('direct-message-moderators')
  const { api, transport } = setup(fixturePage)
  expect(await api.moderators({ search: '林晓', status: 'granted' }, 'page-token')).toEqual({
    items: fixturePage.data.map((resource: { id: string; attributes: Record<string, unknown> }) => ({ id: resource.id, ...resource.attributes })),
    next_cursor: null,
  })
  const request = new URL(transport.mock.lastCall![0].path, 'https://example.test')
  expect(request.pathname).toBe('/api/v1/platform/direct-message-moderators')
  expect(Object.fromEntries(request.searchParams)).toEqual({ search: '林晓', 'filter[status]': 'granted', 'page[after]': 'page-token' })
  transport.mockResolvedValueOnce({ status: 403, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('direct-message-moderators-forbidden') })
  await expect(api.moderators()).rejects.toMatchObject({ status: 403, code: 'forbidden' })
  fixturePage.data[0].attributes.can_view = 'yes'
  await expect(api.moderators()).rejects.toMatchObject({ code: 'invalid_document' })
})
it('reads cursor pages with explicit identity and official discriminator validation', async () => {
  const { api } = setup(fixture('direct-message-conversations'))
  expect(await api.list()).toMatchObject({ next_cursor: null, items: [{ kind: 'peer', official: false }] })
  const body = fixture('direct-message-conversations'); body.data[0].attributes.official = true
  await expect(setup(body).api.list()).rejects.toMatchObject({ code: 'invalid_document' })
  expect(() => readConversation({ ...body.data[0].attributes, id: body.data[0].id })).toThrow()
})
it('keeps idempotency IDs and exact JSON:API write types for ordinary and official sends', async () => {
  const body = fixture('direct-message'), draft = { text: '你好', client_message_id: body.data.attributes.client_message_id }
  const { api, transport } = setup(body)
  await api.send(body.data.attributes.conversation_id, draft)
  await api.send(body.data.attributes.conversation_id, draft)
  await api.officialSend(body.data.attributes.conversation_id, draft)
  for (const [request] of transport.mock.calls) expect(JSON.parse(request.body)).toEqual({ data: { type: 'direct-messages', attributes: draft } })
})
it('writes read cursors, preferences, official first contact and evidence resolutions separately', async () => {
  const { api, transport } = setup({ data: { type: 'x', id: 'result', attributes: {} } })
  await api.read('conversation', 3); await api.preferences('conversation', true)
  await api.officialStart({ target_account_id: 'user', contact_reason: 'account', internal_basis: 'ticket', text: '你好', client_message_id: 'key' })
  await api.resolve('report', '已处理')
  expect(transport.mock.calls.map(([request]) => JSON.parse(request.body).data.type)).toEqual(['direct-message-read-cursors', 'direct-message-preferences', 'official-direct-message-contacts', 'direct-message-report-resolutions'])
})
it('never mixes notification read-all with private read cursors and propagates cursor cancellation', async () => {
  const { api, transport } = setup(fixture('direct-message-conversations'))
  await api.list('cursor')
  expect(transport.mock.lastCall![0].path).toBe('/api/v1/miniapp/direct-message-conversations?page%5Bafter%5D=cursor')
  const signal = { aborted: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  await expect(api.list(undefined, signal)).rejects.toMatchObject({ code: 'cancelled' })
  await expect(api.messages('id', { before: 3, after: 1 })).rejects.toThrow('游标')
})
it('requires an opaque version and consistent unread reminder counts in summaries', async () => {
  const body = fixture('direct-message-summary')
  expect(await setup(body).api.summary()).toEqual({ id: body.data.id, ...body.data.attributes })
  body.data.attributes.reminder_count = 3
  await expect(setup(body).api.summary()).rejects.toMatchObject({ code: 'invalid_document' })
  body.data.attributes.reminder_count = 1
  delete body.data.attributes.version
  await expect(setup(body).api.summary()).rejects.toMatchObject({ code: 'invalid_document' })
})
