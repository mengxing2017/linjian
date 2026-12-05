import { afterEach, expect, it, vi } from 'vitest'
import { createVisiblePoll } from '../src/features/direct-messages/poll'
afterEach(() => vi.useRealTimers())
it('coalesces concurrent refreshes, backs off and stops when hidden', async () => {
  vi.useFakeTimers()
  const read = vi.fn().mockResolvedValue(undefined)
  const poll = createVisiblePoll(read, 5000)
  await Promise.all([poll.start(), poll.refresh(), poll.refresh()])
  expect(read).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(5500)
  expect(read).toHaveBeenCalledTimes(2)
  poll.stop()
  await vi.advanceTimersByTimeAsync(60000)
  expect(read).toHaveBeenCalledTimes(2)
})
it('does not create a second polling chain on manual refresh or late completion after hide', async () => {
  vi.useFakeTimers()
  let resolve!: () => void
  const read = vi.fn().mockImplementationOnce(() => new Promise<void>(done => { resolve = done })).mockResolvedValue(undefined)
  const poll = createVisiblePoll(read, 5000)
  const started = poll.start()
  await Promise.resolve()
  poll.stop(); resolve(); await started
  await vi.advanceTimersByTimeAsync(60000)
  expect(read).toHaveBeenCalledOnce()
  await poll.start(); await poll.refresh(); await poll.refresh()
  expect(vi.getTimerCount()).toBe(1)
  poll.stop()
})
