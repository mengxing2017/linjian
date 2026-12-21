import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createCommunityClient } from '../src/modules/community'

const fixture = JSON.parse(readFileSync(new URL('../fixtures/post-summaries.json', import.meta.url), 'utf8'))
const cancelled = JSON.parse(readFileSync(new URL('../fixtures/post-summary-cancelled.json', import.meta.url), 'utf8')).data
const school = fixture.data[0].attributes.school_id

function setup(body: unknown = fixture) {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  const client = createClient(transport)
  return { transport, api: createCommunityClient(client) }
}

it('uses a separate summary resource and stable ten-item pages with cancellation', async () => {
  const { api, transport } = setup()
  const signal = new AbortController().signal
  expect((await api.postSummaries(school, { page: 2 }, signal)).items[0]).toMatchObject({ excerpt: '讨论正文' })
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({
    path: `/api/v1/schools/${school}/post-summaries?page[number]=2&page[size]=10&search=&mine=false&tag=`, signal,
  }))
  await api.postSummaries(school, { page: 3, pageSize: 10 })
  expect(transport.mock.calls[1][0].path).toContain('page[number]=3&page[size]=10')
})

it('rejects wrong scopes, full-post masquerades and malformed summaries', async () => {
  for (const patch of [
    { is_top: undefined }, { is_top: null }, { is_top: 'true' }, { school_id: 'other' }, { excerpt: '🌟'.repeat(242) }, { excerpt: null },
    { content: '全文' }, { images: [] }, { cover: 1 }, { like_count: -1 }, { tags: [1] },
    { liked: undefined }, { liked: 0 }, { can_interact: undefined }, { can_share: 'true' }, { phone_verification_required: 1 },
    { author_id: null }, { author_id: undefined }, { author_id: '' }, { account_state: 'cancelled' },
    { author_id: null, account_state: 'cancelled', image_count: 1 },
  ]) {
    const body = { ...fixture, data: [{ ...fixture.data[0], attributes: { ...fixture.data[0].attributes, ...patch } }] }
    await expect(setup(body).api.postSummaries(school)).rejects.toMatchObject({ code: 'invalid_document' })
  }
  for (const pageSize of [0, 101, NaN, 1.5]) {
    const { api, transport } = setup()
    await expect(api.postSummaries(school, { pageSize })).rejects.toThrow()
    expect(transport).not.toHaveBeenCalled()
  }
})

it('preserves a mixed page of ordinary and cancelled authors and its pagination', async () => {
  const { api } = setup({ ...fixture, data: [fixture.data[0], cancelled] })
  const result = await api.postSummaries(school)
  expect(result.items.map(item => item.id)).toEqual([fixture.data[0].id, cancelled.id])
  expect(result.items[1]).toMatchObject({ author_id: null, account_state: 'cancelled', author_name: '账号已注销', image_previews: [] })
  expect(result.page).toEqual(fixture.meta.page)
})

it.each([{}, { kind: 'collect' as const }, { mine: true }])('keeps image metadata valid on a later page for %o', async filter => {
  const page = { number: 2, size: 10, has_more: true }
  const data = 'mine' in filter ? fixture.data : [cancelled]
  const { api } = setup({ data, meta: { page } })
  const result = await api.postSummaries(school, { ...filter, page: 2 })
  expect(result.items[0]).toMatchObject({ image_count: 0, cover: null, image_previews: [] })
  expect(result.page).toEqual(page)
})

it.each([true, false])('preserves pin state %s in summaries', async is_top => {
  const body = structuredClone(fixture)
  body.data[0].attributes.is_top = is_top
  expect((await setup(body).api.postSummaries(school)).items[0]).toMatchObject({ is_top })
})
