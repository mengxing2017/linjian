import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { setCsrf } from '../src/http'
import { identity } from '../src/modules/business/identity-client'

const fixture = JSON.parse(readFileSync(new URL('../fixtures/platform-admin-accounts.json', import.meta.url), 'utf8'))
const headers = { 'Content-Type': 'application/vnd.api+json' }

afterEach(() => {
  setCsrf('')
  vi.unstubAllGlobals()
})

it('creates and deletes a platform administrator through the shared browser client', async () => {
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json(fixture.created, { status: 201, headers }))
    .mockResolvedValueOnce(Response.json(fixture.deleted, { headers }))
    .mockResolvedValueOnce(Response.json(fixture.last_admin, { status: 409, headers }))
  vi.stubGlobal('fetch', fetcher)
  setCsrf('csrf')
  const created = await identity.createPlatformAdmin(fixture.create.data.attributes)
  expect(created).toEqual({ id: fixture.created.data.id, ...fixture.created.data.attributes })
  expect(fetcher).toHaveBeenNthCalledWith(1, '/api/v1/platform-admins', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', body: JSON.stringify(fixture.create),
    headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }),
  }))
  await expect(identity.deletePlatformAdmin(created.id)).resolves.toBeNull()
  expect(fetcher).toHaveBeenNthCalledWith(2, `/api/v1/platform-admins/${created.id}`, expect.objectContaining({
    method: 'DELETE', body: undefined, headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }),
  }))
  await expect(identity.deletePlatformAdmin(created.id)).rejects.toMatchObject({ status: 409, code: 'last_platform_admin' })
})

it('sends status changes as an accounts resource', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(fixture.deleted, { headers }))
  vi.stubGlobal('fetch', fetcher)
  setCsrf('csrf')
  const id = fixture.created.data.id
  await expect(identity.setPlatformAdminActive(id, false)).resolves.toBeNull()
  expect(fetcher).toHaveBeenCalledWith(`/api/v1/platform-admins/${id}/status`, expect.objectContaining({
    method: 'PUT', body: JSON.stringify(fixture.disable),
    headers: expect.objectContaining({ 'X-CSRF-Token': 'csrf' }),
  }))
})
