import { afterEach, expect, it, vi } from 'vitest'
import { createNextPageBuffer } from '../src/features/community/next-page-buffer'

afterEach(() => vi.useRealTimers())

it('consumes a ready page only once and never duplicates a pending load', async () => {
  const buffer = createNextPageBuffer<number>()
  const read = vi.fn(async () => 2)
  expect(buffer.start('feed:2', read)).toBe(true)
  expect(buffer.start('feed:2', read)).toBe(false)
  await Promise.resolve(); await Promise.resolve()
  const page = buffer.take('feed:2')!
  expect(page.ready).toBe(true)
  expect(buffer.take('feed:2')).toBeUndefined()
  await expect(page.result).resolves.toEqual({ kind: 'ready', value: 2 })
  expect(read).toHaveBeenCalledOnce()
  page.release()
})

it('expires unused results and rejects a different scope', async () => {
  vi.useFakeTimers()
  const buffer = createNextPageBuffer<number>(3000, 15000)
  buffer.start('old:2', async () => 2)
  await vi.advanceTimersByTimeAsync(0)
  expect(buffer.take('new:2')).toBeUndefined()
  buffer.start('new:2', async () => 2)
  await vi.advanceTimersByTimeAsync(15000)
  expect(buffer.take('new:2')).toBeUndefined()
})

it('cancels a timed-out shared request without letting late completion populate the slot', async () => {
  vi.useFakeTimers()
  const buffer = createNextPageBuffer<number>()
  let finish!: (value: number) => void
  const read = vi.fn((_signal: { aborted: boolean }) => new Promise<number>(resolve => { finish = resolve }))
  buffer.start('feed:2', read)
  const borrowed = buffer.take('feed:2')!
  expect(borrowed.ready).toBe(false)
  await vi.advanceTimersByTimeAsync(3000)
  expect(read.mock.calls[0][0].aborted).toBe(true)
  await expect(borrowed.result).resolves.toEqual({ kind: 'cancelled' })
  borrowed.release()
  finish(2)
  expect(buffer.take('feed:2')).toBeUndefined()
})
