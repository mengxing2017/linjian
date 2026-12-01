import { expect, it, vi } from 'vitest'
import { refreshAfterWrite } from './refresh-after-write'

it('keeps a rejected refresh separate from an already accepted write', async () => {
  const failure = vi.fn()
  expect(await refreshAfterWrite(() => Promise.reject(new Error('读取失败')), failure)).toBe(false)
  expect(failure).toHaveBeenCalledTimes(1)
})

it('recognizes refetch error results including parallel refreshes', async () => {
  const failure = vi.fn()
  expect(await refreshAfterWrite(async () => [{ error: null }, { error: new Error('读取失败') }], failure)).toBe(false)
  expect(failure).toHaveBeenCalledTimes(1)
})

it('does not create a warning for a successful refresh', async () => {
  const failure = vi.fn()
  expect(await refreshAfterWrite(async () => [{ error: null }, undefined], failure)).toBe(true)
  expect(failure).not.toHaveBeenCalled()
})
