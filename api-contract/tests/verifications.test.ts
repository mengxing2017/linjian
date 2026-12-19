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

it('uses only school-scoped URLs and keeps sensitive values out of the queue', async () => {
  const body = JSON.parse(readFileSync(new URL('../fixtures/school-verification-applications.json', import.meta.url), 'utf8'))
  const headers = { 'content-type': 'application/vnd.api+json' }
  const transport = vi.fn().mockResolvedValue({ status: 200, headers, body })
  const client = createVerificationsClient(createClient(transport))
  const { signal } = new AbortController()
  const path = '/api/v1/schools/campus-1/verification-applications'
  const result = await client.schoolList('campus-1', { status: 'pending', kind: 'student', page: 2 }, signal)
  expect(transport.mock.lastCall?.[0]).toMatchObject({ path: `${path}?status=pending&kind=student&page[number]=2`, signal })
  const item = result.items[0]!
  expect(item).toMatchObject({ business: null, materials: [] })
  expect(item).not.toHaveProperty('student_number')
  transport.mockResolvedValue({ status: 200, headers, body: { data: body.data[0] } })
  await client.schoolDetail('campus-1', item.id, signal)
  expect(transport.mock.lastCall?.[0]).toMatchObject({ path: `${path}/${item.id}`, signal })
  await client.schoolDecide('campus-1', item, 'rejected', '证明资料不完整', signal)
  const decision = transport.mock.lastCall?.[0]
  expect(decision).toMatchObject({ method: 'POST', path: `${path}/${item.id}/decisions`, signal })
  expect(JSON.parse(decision.body)).toEqual({ data: { type: 'verification-decisions', attributes: { revision: 1, decision: 'rejected', reason: '证明资料不完整' } } })
  await client.schoolNumber('campus-1', item.id, signal)
  expect(transport.mock.lastCall?.[0]).toMatchObject({ path: `${path}/${item.id}/student-number`, signal })
  transport.mockResolvedValue({ status: 200, headers: { 'content-type': 'image/png' }, body: new ArrayBuffer(8) })
  await client.schoolPreview('campus-1', item.id, 'material-1', signal)
  expect(transport.mock.lastCall?.[0]).toMatchObject({ path: `${path}/${item.id}/materials/material-1`, signal, binary: true })
})
