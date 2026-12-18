import { afterEach, expect, it, vi } from 'vitest'
import { requiresSession } from '../src/app/request-policy'

const source = '/api/v1/miniapp/default-avatar-assets/student-v1-01'
function png() {
  const data = new Uint8Array(33)
  data.set([137, 80, 78, 71, 13, 10, 26, 10])
  return data.buffer
}
function platform() {
  const files = new Map<string, ArrayBuffer>()
  const manager = {
    accessSync: (path: string) => { if (!files.has(path)) throw new Error('missing') },
    readdirSync: () => [...files.keys()].map(path => path.split('/').pop()),
    statSync: (path: string) => ({ size: files.get(path)?.byteLength, lastAccessedTime: 0, isFile: () => files.has(path) }),
    writeFile: ({ filePath, data, success }: { filePath: string; data: ArrayBuffer; success: () => void }) => { files.set(filePath, data); success() },
    renameSync: (old: string, next: string) => { files.set(next, files.get(old)!); files.delete(old) },
    unlinkSync: (path: string) => { files.delete(path) },
    unlink: ({ filePath }: { filePath: string }) => { files.delete(filePath) },
  }
  vi.stubGlobal('uni', { env: { USER_DATA_PATH: '/avatar-test' }, getFileSystemManager: () => manager })
  return files
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

it('downloads a shared public avatar once and reuses its file after a restart', async () => {
  const files = platform()
  const cache = await import('../src/shared/default-avatar-files')
  const first = vi.fn(async () => png()), second = vi.fn(async () => png()), owner = {}
  const one = cache.defaultAvatarFile(source, first, owner)
  const two = cache.defaultAvatarFile(source, second, {})
  cache.releaseDefaultAvatar(owner)
  const path = await two
  expect(await one).toBe(path)
  expect(first).toHaveBeenCalledOnce()
  expect(second).not.toHaveBeenCalled()
  expect([...files.keys()]).toEqual([path])
  vi.resetModules()
  const restarted = await import('../src/shared/default-avatar-files')
  expect(await restarted.defaultAvatarFile(source, second, {})).toBe(path)
  expect(second).not.toHaveBeenCalled()
})

it('rejects non-PNG data and does not let an old decode failure remove a rebuilt file', async () => {
  const files = platform()
  const cache = await import('../src/shared/default-avatar-files')
  await expect(cache.defaultAvatarFile(source, async () => new ArrayBuffer(33), {})).rejects.toThrow('格式无效')
  expect(files.size).toBe(0)
  const download = vi.fn(async () => png()), one = {}, two = {}, newOwner = {}
  const path = (await cache.defaultAvatarFile(source, download, one))!
  await cache.defaultAvatarFile(source, download, two)
  cache.invalidateDefaultAvatar(source, path, one)
  await cache.defaultAvatarFile(source, download, newOwner)
  cache.invalidateDefaultAvatar(source, path, two)
  expect(files.has(path)).toBe(true)
  expect(download).toHaveBeenCalledTimes(2)
})

it('only recognizes exact public resource paths and cancels an unowned download', async () => {
  platform()
  const cache = await import('../src/shared/default-avatar-files')
  const download = vi.fn(async () => png()), owner = {}
  for (const path of [`https://example.com${source}`, `${source}?v=1`, `${source}\n`, '/api/v1/schools/x/community-users/u/avatar?v=student-v1-01']) {
    expect(cache.defaultAvatarFile(path, download, owner)).toBeUndefined()
    expect(requiresSession(path)).toBe(true)
  }
  expect(requiresSession(source)).toBe(false)
  const reading = cache.defaultAvatarFile(source, download, owner)
  cache.releaseDefaultAvatar(owner)
  await expect(reading).rejects.toThrow('已取消')
  expect(download).not.toHaveBeenCalled()
})
