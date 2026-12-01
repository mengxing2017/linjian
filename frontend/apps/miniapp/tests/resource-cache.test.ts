import { afterEach, expect, it, vi } from 'vitest'
import { createResourceCache } from '../src/shared/resource-cache'
afterEach(() => vi.useRealTimers())

it('shares in-flight config and reuses it only inside its TTL and scope', async () => {
  vi.useFakeTimers()
  const cache = createResourceCache<number>(100)
  const load = vi.fn().mockResolvedValue(1)
  const first = cache.read('scope:school', load)
  expect(cache.read('scope:school', load)).toBe(first)
  await first
  await cache.read('scope:school', load)
  expect(load).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(101)
  await cache.read('scope:school', load)
  expect(load).toHaveBeenCalledTimes(2)
  await cache.read('other:school', load)
  await cache.read('scope:school', load, true)
  expect(load).toHaveBeenCalledTimes(4)
})

it('does not cache failures or accept late results from the previous scope', async () => {
  const cache = createResourceCache<string>()
  await expect(cache.read('same', async () => { throw new Error('offline') })).rejects.toThrow('offline')
  let finish!: (value: string) => void
  const old = cache.read('same', () => new Promise(resolve => { finish = resolve }))
  cache.clear()
  const fresh = cache.read('same', async () => 'fresh')
  finish('old')
  await expect(old).rejects.toThrow('资源范围已改变')
  await expect(fresh).resolves.toBe('fresh')
  expect(cache.read('same', vi.fn())).toBe(fresh)
})
