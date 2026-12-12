import { expect, it, vi } from 'vitest'
import { canClearCancellationAccount, createCancellationFlow } from '../src/pages/user/features/identity/cancellation-flow'
import type { CancellationInput, CancellationReceipt } from '../src/features/identity/api'

const input: CancellationInput = { challenge: 'secret', request_key: 'key', confirmation_text: '确认注销', notice_version: 'linjian-cancellation-v1' }
const receipt: CancellationReceipt = { id: 'request', state: 'closing', phase: 'processing', created_at: '2026-12-01T00:00:00Z', completed_at: null }

it('never clears a newly registered or switched account when recovering an old receipt', () => {
  expect(canClearCancellationAccount('old-account', 'new-account')).toBe(false)
  expect(canClearCancellationAccount('', 'new-account')).toBe(false)
  expect(canClearCancellationAccount('old-account', 'old-account')).toBe(true)
  expect(canClearCancellationAccount('old-account', '')).toBe(true)
})

it('persists the original request before sending and clears only after confirmed success', async () => {
  const order: string[] = []
  const flow = createCancellationFlow({ persist: () => { order.push('persist') }, submit: async () => { order.push('submit'); return receipt }, status: vi.fn(), clearAccount: () => { order.push('clear') } })
  expect(await flow.submit(input)).toEqual(receipt)
  expect(order).toEqual(['persist', 'submit', 'clear'])
})

it('preserves recovery after a lost response without pretending cancellation succeeded', async () => {
  const clearAccount = vi.fn()
  const status = vi.fn().mockResolvedValue(receipt)
  const flow = createCancellationFlow({ persist: vi.fn(), submit: vi.fn().mockRejectedValue(new Error('timeout')), status, clearAccount })
  await expect(flow.submit(input)).rejects.toThrow('timeout')
  expect(clearAccount).not.toHaveBeenCalled()
  expect(await flow.recover(input.challenge)).toEqual(receipt)
  expect(status).toHaveBeenCalledWith('secret')
  expect(clearAccount).toHaveBeenCalledOnce()
})
