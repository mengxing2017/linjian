import { afterEach, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ scope: 'scope', load: vi.fn(), write: vi.fn(), remove: vi.fn(), clear: undefined as (() => void) | undefined }))
vi.mock('../src/features/community/api', () => ({ communityApi: { authorAvatar: state.load } }))
vi.mock('../src/features/school-context/context', () => ({ scopeKey: () => state.scope, onScopeChange: (clear: () => void) => { state.clear = clear } }))
vi.mock('../src/shared/local-files', () => ({ writeLocalFile: state.write }))
import { authorAvatarFile, releaseAuthorAvatars, authorAvatarCache } from '../src/features/community/author-avatar-files'
afterEach(() => { state.clear?.(); vi.unstubAllGlobals(); vi.clearAllMocks(); state.scope = 'scope' })
function platform() { vi.stubGlobal('uni', { env: { USER_DATA_PATH: '/tmp' }, getFileSystemManager: () => ({ unlink: state.remove }) }) }

it('deduplicates author/version loads and keeps other owners alive', async () => {
  platform()
  let finish!: (bytes: ArrayBuffer) => void
  let aborted = false
  state.load.mockImplementation((_source, signal) => {
    signal.addEventListener('abort', () => { aborted = true })
    return new Promise<ArrayBuffer>(resolve => { finish = resolve })
  })
  const a = {}, b = {}
  const first = authorAvatarFile('/post/one', 'author', 'version', a)
  const second = authorAvatarFile('/comment/two', 'author', 'version', b)
  expect(state.load).toHaveBeenCalledOnce()
  releaseAuthorAvatars(a)
  expect(aborted).toBe(false)
  finish(new ArrayBuffer(8))
  expect(await first).toBe(await second)
  expect(authorAvatarCache()).toMatchObject({ entries: 1, pinned: 1, maxEntries: 24, maxBytes: 16 * 1024 * 1024 })
  releaseAuthorAvatars(b)
})

it('rejects a previous scope response and clears cached files when scope changes', async () => {
  platform()
  let finish!: (bytes: ArrayBuffer) => void
  state.load.mockImplementation(() => new Promise<ArrayBuffer>(resolve => { finish = resolve }))
  const first = authorAvatarFile('/old', 'author', 'version', {})
  state.scope = 'new'
  state.clear?.()
  finish(new ArrayBuffer(8))
  await expect(first).rejects.toThrow('登录状态已改变')
  expect(state.write).not.toHaveBeenCalled()
  state.load.mockResolvedValue(new ArrayBuffer(8))
  await authorAvatarFile('/new', 'author', 'version', {})
  state.clear?.()
  expect(state.remove).toHaveBeenCalled()
  expect(authorAvatarCache().entries).toBe(0)
})
