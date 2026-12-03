import { afterEach, expect, it, vi } from 'vitest'
const scope = vi.hoisted(() => ({ key: 'first', change: () => {} }))
vi.mock('../src/features/school-context/context', () => ({
  scopeKey: () => scope.key,
  onScopeChange: (callback: () => void) => { scope.change = callback },
}))
vi.mock('../src/features/operations/api', () => ({ serviceApi: { event: vi.fn(), outcome: vi.fn() } }))
import { sendServiceEvent, sendServiceOutcome } from '../src/features/operations/service-metrics'
import { telemetryQueue } from '../src/app/telemetry'
import { serviceApi, type OperationEvent, type OperationOutcome } from '../src/features/operations/api'
const event = { event_id: 'click', event_type: 'click' } as OperationEvent
const outcome = { event_id: 'outcome', click_id: 'click' } as OperationOutcome
afterEach(() => { telemetryQueue.clear(); scope.key = 'first'; vi.useRealTimers() })
it('retains click IDs through retries and sends outcomes only after the click was delivered', async () => {
  vi.useFakeTimers()
  vi.mocked(serviceApi.event).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ id: 'click', accepted: true })
  vi.mocked(serviceApi.outcome).mockResolvedValue({ id: 'outcome', accepted: true })
  const click = sendServiceEvent('school', event)
  sendServiceOutcome('school', scope.key, click, outcome)
  await vi.advanceTimersByTimeAsync(0)
  expect(serviceApi.outcome).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(300)
  expect(await click).toBe(true)
  expect(serviceApi.event).toHaveBeenCalledTimes(2)
  expect(vi.mocked(serviceApi.event).mock.calls.every(call => call[1] === event)).toBe(true)
  expect(serviceApi.outcome).toHaveBeenCalledExactlyOnceWith('school', outcome, expect.objectContaining({ aborted: expect.any(Boolean) }))
  expect(vi.getTimerCount()).toBe(0)
})
it('aborts old-scope click requests and prevents their late outcome delivery', async () => {
  vi.useFakeTimers()
  let signal: { aborted: boolean } | undefined
  vi.mocked(serviceApi.event).mockImplementationOnce((_school, _event, value) => {
    signal = value
    return new Promise(() => {})
  })
  const click = sendServiceEvent('school', event)
  sendServiceOutcome('school', scope.key, click, outcome)
  scope.key = 'second'
  scope.change()
  expect(await click).toBe(false)
  expect(signal?.aborted).toBe(true)
  expect(serviceApi.outcome).not.toHaveBeenCalled()
  expect(telemetryQueue.snapshot().size).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
})
