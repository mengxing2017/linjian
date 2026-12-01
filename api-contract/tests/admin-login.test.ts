import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { identity } from '../src/modules/business/identity-client'
import { adminLoginErrors, createIdentityClient } from '../src/modules/identity'
import { createClient } from '../src/http/client'
import { setCsrf } from '../src/http'
import type { AdminLoginInput } from '../src/modules/identity'

const loginDocument = JSON.parse(readFileSync(new URL('../fixtures/admin-login-request.json', import.meta.url), 'utf8')) as { data: { type: string; attributes: AdminLoginInput } }

const failures = JSON.parse(readFileSync(new URL('../fixtures/admin-login-errors.json', import.meta.url), 'utf8')) as Array<{
  status: number
  body: { errors: Array<{ code: keyof typeof adminLoginErrors; detail: string }> }
}>

afterEach(() => {
  setCsrf('')
  vi.unstubAllGlobals()
})

it.each(failures)('preserves the admin login error contract: $body.errors.0.code', async failure => {
  const error = failure.body.errors[0]!
  expect(adminLoginErrors[error.code]).toEqual({ status: failure.status, message: error.detail })
  const fetcher = vi.fn().mockResolvedValue(Response.json(failure.body, {
    status: failure.status, headers: { 'Content-Type': 'application/vnd.api+json' },
  }))
  vi.stubGlobal('fetch', fetcher)
  await expect(identity.login(loginDocument.data.attributes)).rejects.toMatchObject({
    status: failure.status, code: error.code, message: error.detail,
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/sessions', expect.objectContaining({
    method: 'POST', credentials: 'same-origin',
    body: JSON.stringify(loginDocument),
  }))
})

it('decodes the same captcha fixture through browser and injected clients', async () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/admin-login-captcha.json', import.meta.url), 'utf8'))
  const fetcher = vi.fn().mockResolvedValue(Response.json(fixture, { headers: { 'Content-Type': 'application/vnd.api+json' } }))
  vi.stubGlobal('fetch', fetcher)
  expect(await identity.adminLoginCaptcha()).toEqual({ id: fixture.data.id, ...fixture.data.attributes })
  expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/admin-login-captchas', expect.objectContaining({ method: 'POST', body: JSON.stringify({ data: { type: 'admin-login-captchas', attributes: {} } }) }))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture })
  const controller = new AbortController()
  expect(await createIdentityClient(createClient(transport)).adminLoginCaptcha(controller.signal)).toEqual({ id: fixture.data.id, ...fixture.data.attributes })
  expect(transport).toHaveBeenCalledWith(expect.objectContaining({ signal: controller.signal }))
})

it('exposes Retry-After without updating CSRF on rejected login', async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json({ errors: [{ code: 'rate_limited', detail: '限流' }] }, { status: 429, headers: { 'Retry-After': '17' } }))
  vi.stubGlobal('fetch', fetcher)
  await expect(identity.login({ username: 'operator', password: 'password', captcha_id: 'challenge', captcha_code: 'A7K9' })).rejects.toMatchObject({ status: 429, meta: { retry_after: 17 } })
})
