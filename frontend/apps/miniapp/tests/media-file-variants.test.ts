import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  download: vi.fn().mockResolvedValue(new ArrayBuffer(100)),
  scope: 'first',
  clear: () => {},
}))
vi.mock('../src/features/media/api', () => ({ mediaApi: { download: mocks.download } }))
vi.mock('../src/features/school-context/context', () => ({
  scopeKey: () => mocks.scope,
  onScopeChange: (callback: () => void) => { mocks.clear = callback },
}))
import { imagePath, invalidateImage } from '../src/features/media/files'

afterEach(() => { mocks.clear(); vi.unstubAllGlobals() })
it('deduplicates variants independently and invalidates both on scope changes', async () => {
  const files = { writeFile: vi.fn(options => options.success()), unlink: vi.fn() }
  vi.stubGlobal('uni', { env: { USER_DATA_PATH: '/user' }, getFileSystemManager: () => files })
  const owner = {}
  const source = '/api/v1/schools/school/media/image'
  const [thumbnail, repeated] = await Promise.all([
    imagePath('school', source, owner, 'feed'), imagePath('school', source, owner, 'feed'),
  ])
  expect(thumbnail).toBe(repeated)
  expect(mocks.download).toHaveBeenCalledOnce()
  expect(mocks.download).toHaveBeenLastCalledWith('school', source, expect.objectContaining({ aborted: false }), 'feed', 'visible')
  const original = await imagePath('school', source, owner)
  expect(original).not.toBe(thumbnail)
  expect(mocks.download).toHaveBeenCalledTimes(2)
  mocks.scope = 'second'
  mocks.clear()
  expect(files.unlink).toHaveBeenCalledTimes(2)
  const next = await imagePath('school', source, owner, 'feed')
  expect(next).not.toBe(thumbnail)
  expect(mocks.download).toHaveBeenCalledTimes(3)
})

it('cleans only previous-session image cache files and refetches an invalidated image', async () => {
  mocks.download.mockClear()
  const files = {
    readdir: vi.fn(options => options.success({ files: ['linjian-1-0.img', 'linjian-draft.img', 'draft.jpg'] })),
    writeFile: vi.fn(options => options.success()),
    unlink: vi.fn(options => options.complete?.()),
  }
  vi.stubGlobal('uni', { env: { USER_DATA_PATH: '/user' }, getFileSystemManager: () => files })
  const source = '/api/v1/schools/school/customer-images/service?revision=1'
  const first = await imagePath('school', source)
  expect(files.unlink).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ filePath: '/user/linjian-1-0.img' }))
  invalidateImage('school', source)
  expect(files.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: first }))
  const second = await imagePath('school', source)
  expect(second).not.toBe(first)
  expect(mocks.download).toHaveBeenCalledTimes(2)
})

it('removes a partial file after a failed write and allows a fresh download', async () => {
  mocks.download.mockClear()
  const files = {
    writeFile: vi.fn(options => options.fail(new Error('disk full'))),
    unlink: vi.fn(),
  }
  vi.stubGlobal('uni', { env: { USER_DATA_PATH: '/user' }, getFileSystemManager: () => files })
  const source = '/api/v1/schools/school/media/image'
  await expect(imagePath('school', source)).rejects.toThrow('disk full')
  expect(files.unlink).toHaveBeenCalledOnce()
  files.writeFile.mockImplementation(options => options.success())
  await expect(imagePath('school', source)).resolves.toMatch(/^\/user\/linjian-/)
  expect(mocks.download).toHaveBeenCalledTimes(2)
})

it('evicts a callback-less write from the shared cache and allows retry without accepting its late file', async () => {
  vi.useFakeTimers()
  try {
    mocks.download.mockClear()
    let complete!: () => void
    const files = { writeFile: vi.fn(options => { complete = options.success }), unlink: vi.fn() }
    vi.stubGlobal('uni', { env: { USER_DATA_PATH: '/user' }, getFileSystemManager: () => files })
    const source = '/api/v1/schools/school/media/stalled-write'
    const pending = imagePath('school', source)
    const expired = expect(pending).rejects.toThrow('保存超时')
    await vi.advanceTimersByTimeAsync(10000); await expired
    const oldPath = files.writeFile.mock.calls[0][0].filePath
    complete()
    expect(files.unlink).toHaveBeenLastCalledWith(expect.objectContaining({ filePath: oldPath }))
    files.writeFile.mockImplementation(options => options.success())
    expect(await imagePath('school', source)).not.toBe(oldPath)
    expect(mocks.download).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})
