import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { createClient } from '../src/http/client'
import { createVerificationsClient } from '../src/modules/verifications'

it('decodes the application fixture and submits a revision without exposing the student number', async () => {
  const list = JSON.parse(readFileSync(new URL('../fixtures/verification-applications.json', import.meta.url), 'utf8'))
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: list })
  const client = createVerificationsClient(createClient(transport))
  const result = await client.own()
  expect(result.qualifications).toEqual([])
  expect(result.items[0]).toMatchObject({ kind: 'student', status: 'pending', revision: 1 })
  expect(result.items[0]).not.toHaveProperty('student_number')
  transport.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: { data: list.data[0] } })
  await client.withdraw(result.items[0]!)
  const request = transport.mock.lastCall?.[0]
  expect(request.method).toBe('POST')
  expect(JSON.parse(request.body)).toEqual({ data: { type: 'verification-withdrawals', attributes: { revision: 1 } } })
})

it('passes cancellation to the platform preview and preserves the applicant preview route', async () => {
  const body = new ArrayBuffer(8)
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'image/png' }, body })
  const client = createVerificationsClient(createClient(transport))
  const controller = new AbortController()
  expect(await client.preview('material', true, controller.signal)).toBe(body)
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({
    path: '/api/v1/platform/verification-materials/material', binary: true, signal: controller.signal,
  }))
  expect(await client.preview('material')).toBe(body)
  expect(transport).toHaveBeenLastCalledWith(expect.objectContaining({
    path: '/api/v1/miniapp/verification-materials/material', binary: true,
  }))
})
