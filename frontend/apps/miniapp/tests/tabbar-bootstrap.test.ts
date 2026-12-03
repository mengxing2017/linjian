import { afterEach, expect, it, vi } from 'vitest'
import { createTabbarBootstrap } from '../src/app/tabbar-bootstrap'
afterEach(() => { vi.useRealTimers() })
it('coalesces launch/show retries and installs the bridge once', async () => {
  vi.useFakeTimers()
  let ready = false
  const install = vi.fn(() => ready)
  const bootstrap = createTabbarBootstrap(install)
  bootstrap.start(); bootstrap.start()
  expect(install).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(1)
  ready = true
  await vi.advanceTimersByTimeAsync(50)
  bootstrap.start()
  expect(install).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})
it('cancels on background, resumes and terminates after the bounded retry budget', async () => {
  vi.useFakeTimers()
  const install = vi.fn(() => false)
  const bootstrap = createTabbarBootstrap(install)
  bootstrap.start(); bootstrap.stop()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(1000)
  expect(install).toHaveBeenCalledOnce()
  bootstrap.start()
  await vi.runAllTimersAsync()
  expect(install).toHaveBeenCalledTimes(21)
  expect(vi.getTimerCount()).toBe(0)
})
