import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { identity } from '../src/modules/business/identity-client'
import { adminLoginErrors } from '../src/modules/identity'
import { setCsrf } from '../src/http'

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
  await expect(identity.login('operator', 'incorrect-password')).rejects.toMatchObject({
    status: failure.status, code: error.code, message: error.detail,
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledWith('/api/v1/auth/sessions', expect.objectContaining({
    method: 'POST', credentials: 'same-origin',
    body: JSON.stringify({ data: { type: 'sessions', attributes: { username: 'operator', password: 'incorrect-password' } } }),
  }))
})
