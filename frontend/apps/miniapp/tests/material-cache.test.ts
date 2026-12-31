import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules() })

it('persists private files across restarts, separates owners and removes expired entries', async () => {
  vi.useFakeTimers()
  const disk = new Map<string, unknown>(), unlink = vi.fn(), write = vi.fn(async () => {})
  const download = vi.fn(async () => new ArrayBuffer(8))
  vi.stubGlobal('uni', { env: { USER_DATA_PATH: '/private' }, getFileSystemManager: () => ({ unlink }),
    getStorageSync: (key: string) => disk.get(key), setStorageSync: (key: string, value: unknown) => { disk.set(key, value) } })
  const deadline = Date.now() + 60_000
  const first = await import('../src/shared/material-cache')
  const ownerA = first.materialGroup('verification', 'account-a', 'school', 'application', 1)
  const ownerB = first.materialGroup('verification', 'account-b', 'school', 'application', 1)
  const path = await first.materialPath(ownerA, 'proof', deadline, 'png', download, write)
  vi.clearAllTimers()
  vi.resetModules()
  const restored = await import('../src/shared/material-cache')
  expect(await restored.materialPath(ownerA, 'proof', deadline, 'png', download, write)).toBe(path)
  expect(download).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(await restored.materialPath(ownerB, 'proof', deadline, 'png', download, write)).not.toBe(path)
  expect(download).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: path }))
  await expect(restored.materialPath(ownerA, 'proof', deadline, 'png', download, write)).rejects.toThrow('证明材料已不可查看')
  expect(download).toHaveBeenCalledTimes(2)
})
