import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createAccountNotificationsClient, type AccountNotificationFilter } from '../src/modules/community'
const fixture = (name = 'account-notifications') => JSON.parse(readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'))
function setup(body = fixture()) {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body })
  return { transport, api: createAccountNotificationsClient(createClient(transport)) }
}
it('decodes the follower and accepts unavailable or legacy follow notifications', async () => {
  const body = fixture()
  const follow = body.data[1].attributes
  expect((await setup(body).api.notifications()).items[1].follow_actor).toEqual(follow.follow_actor)
  follow.follow_actor = null
  expect((await setup(body).api.notifications()).items[1].follow_actor).toBeNull()
  delete follow.follow_actor
  expect((await setup(body).api.notifications()).items[1].follow_actor).toBeUndefined()
})
it('rejects invalid followers and followers attached to other notification kinds', async () => {
  const follower = fixture().data[1].attributes.follow_actor
  for (const invalid of ['小林', {}, { ...follower, nickname: '  ' }, { ...follower, id: 'bad' }, { ...follower, id: fixture().data[0].id }]) {
    const body = fixture()
    body.data[1].attributes.follow_actor = invalid
    await expect(setup(body).api.notifications()).rejects.toThrow()
  }
  const body = fixture()
  body.data[0].attributes.follow_actor = body.data[1].attributes.follow_actor
  await expect(setup(body).api.notifications()).rejects.toThrow()
})
it('marks the whole visible inbox read with one bodyless POST and decodes completion', async () => {
  const { api, transport } = setup(fixture('account-notifications-read-all'))
  expect(await api.readAll()).toBeNull()
  expect(transport).toHaveBeenCalledOnce()
  expect(transport.mock.lastCall![0]).toMatchObject({ method: 'POST', path: '/api/v1/miniapp/notifications/read-all' })
  expect(transport.mock.lastCall![0].body).toBeUndefined()
})
it('deletes a notification with one bodyless DELETE', async () => {
  const { api, transport } = setup(fixture('account-notifications-delete'))
  const id = fixture().data[0].id
  expect(await api.remove(id)).toBeNull()
  expect(transport).toHaveBeenCalledOnce()
  expect(transport.mock.lastCall![0]).toMatchObject({ method: 'DELETE', path: `/api/v1/miniapp/notifications/${id}` })
  expect(transport.mock.lastCall![0].body).toBeUndefined()
})
it('does not retry a failed bulk write', async () => {
  const { api, transport } = setup()
  transport.mockRejectedValueOnce(new Error('offline'))
  await expect(api.readAll()).rejects.toThrow()
  expect(transport).toHaveBeenCalledOnce()
})
it('queries the account inbox and system aggregate without a school parameter', async () => {
  const { api, transport } = setup()
  const result = await api.notifications(2, { category: 'system' })
  expect(transport.mock.lastCall![0].path).toBe('/api/v1/miniapp/notifications?page[number]=2&page[size]=20&category=system&verification_results=true')
  expect(result.items[0]).toMatchObject({ scope: 'account', school_id: null, target_post_id: null, payload: { status: 'approved', to_school_name: '目标学校' } })
  await api.read(result.items[0].id)
  expect(transport.mock.lastCall![0]).toMatchObject({ method: 'POST', path: `/api/v1/miniapp/notifications/${result.items[0].id}/read` })
})
it('rejects combined, unknown and pseudo-kind filters before transport', async () => {
  const { api, transport } = setup()
  for (const filter of [{ kind: 'like', category: 'system' }, { kind: 'system' }, { category: 'moderation' }, { kind: '' }]) {
    await expect(api.notifications(1, filter as AccountNotificationFilter)).rejects.toThrow('消息分类无效')
  }
  expect(transport).not.toHaveBeenCalled()
})
it('validates typed result snapshots and prevents account messages acquiring post targets', async () => {
  for (const mutation of [
    (value: ReturnType<typeof fixture>) => { value.data[0].attributes.target_post_id = value.data[0].id },
    (value: ReturnType<typeof fixture>) => { value.data[0].attributes.payload = null },
    (value: ReturnType<typeof fixture>) => { value.data[0].attributes.payload.status = 'pending' },
    (value: ReturnType<typeof fixture>) => { value.data[0].attributes.payload.request_id = value.data[0].id },
  ]) {
    const body = fixture(); mutation(body)
    await expect(setup(body).api.notifications()).rejects.toMatchObject({ code: 'invalid_document' })
  }
})
it('reads the matching summary fixture and rejects negative or fractional counters', async () => {
  const body = fixture('account-notification-summary')
  expect(await setup(body).api.summary()).toMatchObject({ unread_count: 1, system: 1 })
  for (const count of [-1, 1.5]) {
    const invalid = structuredClone(body); invalid.data.attributes.system = count
    await expect(setup(invalid).api.summary()).rejects.toMatchObject({ code: 'invalid_document' })
  }
})
it('propagates summary cancellation to transport and rejects a late result', async () => {
  const { api, transport } = setup(fixture('account-notification-summary'))
  const signal = { aborted: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  transport.mockImplementationOnce(async () => {
    signal.aborted = true
    return { status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('account-notification-summary') }
  })
  await expect(api.summary(signal)).rejects.toMatchObject({ code: 'cancelled' })
  expect(transport.mock.lastCall![0].signal).toBe(signal)
})
