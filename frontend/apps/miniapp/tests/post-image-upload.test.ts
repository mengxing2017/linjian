import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ scope: 'first', upload: vi.fn(), key: 0 }))
vi.mock('../src/features/media/api', () => ({ mediaApi: { upload: mocks.upload }, uploadKey: () => `key-${++mocks.key}` }))
vi.mock('../src/features/school-context/context', () => ({ scopeKey: () => mocks.scope, onScopeChange: vi.fn() }))
import { createPostImagePreparation, MAX_UPLOAD_BYTES } from '../src/features/media/post-image'
import { uploadImage } from '../src/features/media/files'

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); mocks.scope = 'first' })

function setup(size = 4 * 1024 * 1024) {
  const sizes = new Map([['/source', size], ['/compressed', 700 * 1024]])
  const unlink = vi.fn()
  const readFile = vi.fn(options => options.success({ data: new ArrayBuffer(sizes.get(options.filePath) ?? 0) }))
  const getFileInfo = vi.fn(options => {
    if (sizes.has(options.filePath)) options.success({ size: sizes.get(options.filePath) })
    else options.fail({ errMsg: 'missing' })
  })
  const compressImage = vi.fn(options => options.success({ tempFilePath: '/compressed' }))
  vi.stubGlobal('uni', {
    getFileSystemManager: () => ({ getFileInfo, readFile, unlink }),
    getImageInfo: vi.fn(options => options.success({ width: 3000, height: 2000, type: 'jpeg' })),
    compressImage,
  })
  return { sizes, compressImage, unlink, getFileInfo, readFile }
}

it('precompresses a large source without reading it into JS and reuses the exact file on retry', async () => {
  const platform = setup(8 * 1024 * 1024)
  const session = createPostImagePreparation()
  const item = { path: '/source', key: 'retry-key' }
  expect(await session.prepare(item, () => true)).toBe('/compressed')
  expect(platform.compressImage).toHaveBeenCalledWith(expect.objectContaining({ src: '/source', quality: 72, compressedWidth: 1600, compressedHeight: 1067 }))
  mocks.upload.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ id: 'asset' })
  await expect(uploadImage('school', '/compressed', 'post_image', item.key)).rejects.toThrow('network')
  expect(await session.prepare(item, () => true)).toBe('/compressed')
  await uploadImage('school', '/compressed', 'post_image', item.key)
  expect(platform.compressImage).toHaveBeenCalledOnce()
  expect(mocks.upload.mock.calls.map(call => call[3])).toEqual(['retry-key', 'retry-key'])
  expect(platform.readFile.mock.calls.every(call => call[0].filePath === '/compressed')).toBe(true)
  session.release(item.key)
  expect(platform.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/compressed' }))
  expect(platform.unlink).not.toHaveBeenCalledWith(expect.objectContaining({ filePath: '/source' }))
})

it('changes the key when the system removes a previously prepared temporary file', async () => {
  const platform = setup()
  const session = createPostImagePreparation()
  const item = { path: '/source', key: 'old-key' }
  await session.prepare(item, () => true)
  platform.sizes.delete('/compressed')
  platform.compressImage.mockImplementation(options => {
    platform.sizes.set('/new', 500 * 1024)
    options.success({ tempFilePath: '/new' })
  })
  expect(await session.prepare(item, () => true)).toBe('/new')
  expect(item.key).not.toBe('old-key')
  session.clear()
})

it('does not delete the selected result when the platform reuses a compression path', async () => {
  const platform = setup()
  let attempt = 0
  platform.compressImage.mockImplementation(options => {
    platform.sizes.set('/compressed', ++attempt < 3 ? (4 - attempt) * 1024 * 1024 : 700 * 1024)
    options.success({ tempFilePath: '/compressed' })
  })
  const session = createPostImagePreparation()
  expect(await session.prepare({ path: '/source', key: 'reused' }, () => true)).toBe('/compressed')
  expect(platform.unlink).not.toHaveBeenCalled()
  session.clear()
  expect(platform.unlink).toHaveBeenCalledTimes(1)
})

it('falls back to the server only within the input cap when platform compression is unavailable', async () => {
  const platform = setup(MAX_UPLOAD_BYTES)
  platform.compressImage.mockImplementation(options => options.fail({ errMsg: 'not supported' }))
  const session = createPostImagePreparation()
  expect(await session.prepare({ path: '/source', key: 'allowed' }, () => true)).toBe('/source')
  platform.sizes.set('/source', MAX_UPLOAD_BYTES + 1)
  await expect(session.prepare({ path: '/source', key: 'rejected' }, () => true)).rejects.toThrow('5 MiB')
  expect(platform.readFile).not.toHaveBeenCalled()
  session.clear()
  expect(platform.unlink).not.toHaveBeenCalled()
})

it('checks actual sizes, bounds attempts and deletes intermediate temporary files', async () => {
  const platform = setup()
  let attempt = 0
  platform.compressImage.mockImplementation(options => {
    const path = `/attempt-${++attempt}`
    platform.sizes.set(path, (4 * 1024 * 1024) - attempt * 1024)
    options.success({ tempFilePath: path })
  })
  const session = createPostImagePreparation()
  expect(await session.prepare({ path: '/source', key: 'bounded' }, () => true)).toBe('/attempt-3')
  expect(attempt).toBe(3)
  expect(platform.unlink).toHaveBeenCalledTimes(2)
  session.clear()
  expect(platform.unlink).toHaveBeenCalledTimes(3)
})

it('cleans a late compression result and never uploads after cancellation', async () => {
  const platform = setup()
  let finish!: (value: { tempFilePath: string }) => void
  platform.compressImage.mockImplementation(options => { finish = options.success })
  const session = createPostImagePreparation()
  const pending = session.prepare({ path: '/source', key: 'cancelled' }, () => true)
  await vi.waitFor(() => expect(platform.compressImage).toHaveBeenCalledOnce())
  session.clear()
  finish({ tempFilePath: '/compressed' })
  await expect(pending).rejects.toThrow('已改变')
  expect(platform.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/compressed' }))
  expect(mocks.upload).not.toHaveBeenCalled()
})

it('does not send stale-account bytes after a scope change during reading', async () => {
  const platform = setup(100)
  platform.readFile.mockImplementation(options => {
    mocks.scope = 'second'
    options.success({ data: new ArrayBuffer(100) })
  })
  await expect(uploadImage('school', '/source', 'post_image', 'stale')).rejects.toThrow('已改变')
  expect(mocks.upload).not.toHaveBeenCalled()
})

it('checks the size before reading and checks the actual byte length again before sending', async () => {
  const platform = setup(MAX_UPLOAD_BYTES + 1)
  await expect(uploadImage('school', '/source')).rejects.toThrow('5 MiB')
  expect(platform.readFile).not.toHaveBeenCalled()
  platform.sizes.set('/source', 100)
  platform.readFile.mockImplementation(options => options.success({ data: new ArrayBuffer(MAX_UPLOAD_BYTES + 1) }))
  await expect(uploadImage('school', '/source')).rejects.toThrow('5 MiB')
  expect(mocks.upload).not.toHaveBeenCalled()
})

it('limits local source bytes and pixels without loading the source into JS', async () => {
  const platform = setup(20 * 1024 * 1024 + 1)
  const session = createPostImagePreparation()
  await expect(session.prepare({ path: '/source', key: 'bytes' }, () => true)).rejects.toThrow('20 MiB')
  platform.sizes.set('/source', 100)
  uni.getImageInfo = vi.fn(options => options.success?.({ width: 8193, height: 100 } as UniNamespace.GetImageInfoSuccessData))
  await expect(session.prepare({ path: '/source', key: 'pixels' }, () => true)).rejects.toThrow('尺寸过大')
  expect(platform.compressImage).not.toHaveBeenCalled()
  expect(platform.readFile).not.toHaveBeenCalled()
})

it('keeps feedback evidence bytes unchanged', async () => {
  const platform = setup(100)
  mocks.upload.mockResolvedValue({ id: 'evidence' })
  await uploadImage('school', '/source', 'feedback_evidence', 'evidence')
  expect(platform.compressImage).not.toHaveBeenCalled()
  expect(mocks.upload).toHaveBeenCalledWith('school', expect.any(ArrayBuffer), 'feedback_evidence', 'evidence')
})

it('ends image preparation if file metadata callbacks disappear before an upload starts', async () => {
  vi.useFakeTimers()
  try {
    const platform = setup()
    platform.getFileInfo.mockImplementation(() => {})
    const pending = createPostImagePreparation().prepare({ path: '/source', key: 'item' }, () => true)
    const expired = expect(pending).rejects.toThrow('信息读取超时')
    await vi.advanceTimersByTimeAsync(10000); await expired
    expect(platform.compressImage).not.toHaveBeenCalled()
    expect(mocks.upload).not.toHaveBeenCalled()
  } finally { vi.useRealTimers() }
})
it('cleans a compressed file arriving after its timed-out preparation was rejected', async () => {
  vi.useFakeTimers()
  try {
    const platform = setup(8 * 1024 * 1024)
    let complete!: (value: { tempFilePath: string }) => void
    platform.compressImage.mockImplementation(options => { complete = options.success })
    const pending = createPostImagePreparation().prepare({ path: '/source', key: 'item' }, () => true)
    const expired = expect(pending).rejects.toThrow('5 MiB')
    await vi.advanceTimersByTimeAsync(10000); await expired
    complete({ tempFilePath: '/discarded-late-compression' })
    expect(platform.unlink).toHaveBeenCalledWith(expect.objectContaining({ filePath: '/discarded-late-compression' }))
    expect(platform.readFile).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  } finally { vi.useRealTimers() }
})
