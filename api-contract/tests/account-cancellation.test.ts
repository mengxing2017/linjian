import { expect, it, vi } from 'vitest'
import { createClient, type Transport } from '../src/http/client'
import { createIdentityClient } from '../src/modules/identity'
import fixture from '../fixtures/account-cancellation.json'

it('keeps cancellation capabilities out of URLs and encodes distinct JSON:API resource types', async () => {
  const transport = vi.fn<Transport>().mockResolvedValue({ status: 202, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture })
  const api = createIdentityClient(createClient(transport))
  await api.cancellationChallenge('fresh-wechat-code')
  const input = { challenge: 'secret', request_key: 'key', confirmation_text: '确认注销', notice_version: 'linjian-cancellation-v1' }
  expect((await api.cancelAccount(input)).phase).toBe('manual_review')
  await api.cancellationStatus('secret')
  expect(transport.mock.calls.map(([request]) => JSON.parse(String(request.body)).data.type)).toEqual(['cancellation-challenges', 'account-cancellations', 'account-cancellation-status'])
  expect(transport.mock.calls.every(([request]) => !request.path.includes('secret'))).toBe(true)
})

it('surfaces authentication and ownership errors without replaying cancellation writes', async () => {
  for (const status of [401, 403]) {
    const transport = vi.fn<Transport>().mockResolvedValue({
      status,
      headers: { 'content-type': 'application/vnd.api+json' },
      body: { errors: [{ status: String(status), code: status === 401 ? 'unauthorized' : 'forbidden', title: '拒绝访问' }] },
    })
    const api = createIdentityClient(createClient(transport))
    await expect(api.cancelAccount({ challenge: 'secret', request_key: 'key', confirmation_text: '确认注销', notice_version: 'linjian-cancellation-v1' })).rejects.toMatchObject({ status })
    expect(transport).toHaveBeenCalledOnce()
  }
})
