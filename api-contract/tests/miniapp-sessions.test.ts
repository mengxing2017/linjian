import { expect, it, vi } from 'vitest'
import { createClient, type Transport } from '../src/http/client'
import { createIdentityClient } from '../src/modules/identity'
import fixture from '../fixtures/miniapp-session.json'

it('encodes refresh, reauthentication and logout as JSON:API sessions without placing secrets in URLs', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture })
  const api = createIdentityClient(createClient(transport))
  const value = await api.refreshMiniapp('refresh', 'request-key')
  expect(value.family_id).toBe(fixture.data.attributes.family_id)
  expect(value.access_token).toBe(fixture.data.attributes.access_token)
  expect(value).not.toHaveProperty('token')
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/auth/miniapp/refresh')
  expect(JSON.parse(String(transport.mock.calls[0][0].body))).toEqual({ data: { type: 'sessions', attributes: { refresh_token: 'refresh', request_key: 'request-key' } } })
  await api.logoutMiniapp('refresh')
  await api.reauthenticateMiniapp('refresh', 'request-key', 'fresh-code')
  expect(JSON.parse(String(transport.mock.calls[1][0].body)).data.attributes).toEqual({ refresh_token: 'refresh' })
  expect(JSON.parse(String(transport.mock.calls[2][0].body)).data.attributes).toEqual({ refresh_token: 'refresh', request_key: 'request-key', code: 'fresh-code' })
})

it('forwards cancellation for refresh and reauthentication while decoding the existing credential fixture', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture })
  const signal = { aborted: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  const api = createIdentityClient(createClient(transport))
  expect((await api.refreshMiniapp('refresh', 'key', signal)).family_id).toBe(fixture.data.attributes.family_id)
  expect((await api.reauthenticateMiniapp('refresh', 'key', 'code', signal)).family_id).toBe(fixture.data.attributes.family_id)
  expect(transport.mock.calls.every(([request]) => request.signal === signal)).toBe(true)
})
