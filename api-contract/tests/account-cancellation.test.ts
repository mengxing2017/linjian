import { expect, it, vi } from 'vitest'
import { createClient, type Transport } from '../src/http/client'
import { createIdentityClient } from '../src/modules/identity'
import fixture from '../fixtures/account-cancellation.json'
import review from '../fixtures/account-cancellation-review.json'
import block from '../fixtures/registration-block.json'

it('encodes governance filters and sends exact subject and evidence when revoking', async () => {
  const headers = { 'content-type': 'application/vnd.api+json' }
  const transport = vi.fn<Transport>()
    .mockResolvedValueOnce({ status: 200, headers, body: { data: [block.data] } })
    .mockResolvedValueOnce({ status: 200, headers, body: { data: [review.data] } })
    .mockResolvedValueOnce({ status: 200, headers, body: { data: null } })
  const api = createIdentityClient(createClient(transport))
  const [located] = await api.registrationBlocks(2, { nickname: '青&禾', status: 'active' })
  const [cancelled] = await api.cancellationReviews(1, { record_id: review.data.id, phase: 'manual_review' })
  expect(located.subject?.nickname).toBe('青禾')
  expect(cancelled.subject).toEqual(review.data.attributes.subject)
  expect(transport.mock.calls[0][0].path).toBe('/api/v1/miniapp-registration-blocks?page=2&nickname=%E9%9D%92%26%E7%A6%BE&status=active')
  expect(transport.mock.calls[1][0].path).toBe(`/api/v1/account-cancellations?page=1&record_id=${review.data.id}&phase=manual_review`)
  const input = { revision: 1, expected_source_account_id: block.data.attributes.subject.account_id, evidence_ref: 'AP-231', reason: '已核对', admin_password: 'secret' }
  await api.revokeRegistrationBlock(block.data.id, input)
  expect(JSON.parse(String(transport.mock.calls[2][0].body))).toEqual({ data: { type: 'miniapp-registration-blocks', attributes: input } })
})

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
