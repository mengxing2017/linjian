import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDisplaySnapshots } from '../src/shared/display-snapshots'
import { schoolDirectoryDisplay } from '../src/pages/user/features/school-context/school-directory-display'
import { cachedHomeMenu, readHomeMenu } from '../src/features/community/home-menu-display'
import { cachedProfileDisplay, readProfileDisplay, updateProfileDisplay } from '../src/features/miniapp-users/profile-display'
import { cachedLegalDirectory, readLegalDirectory } from '../src/features/legal-documents/directory-cache'

const state = vi.hoisted(() => ({ session: { user: { id: 'account', bound_school_id: 'school' } }, scope: 'scope', school: { id: 'school' }, listeners: new Set<() => void>(), menu: vi.fn(), profile: vi.fn(), legal: vi.fn() }))
vi.mock('../src/features/identity/session', () => ({ session: state.session }))
vi.mock('../src/features/school-context/context', () => ({ schoolContext: state.school, scopeKey: () => state.scope,
  onScopeChange: (listener: () => void) => { state.listeners.add(listener); return () => state.listeners.delete(listener) } }))
vi.mock('../src/features/community/api', () => ({ homeMenuApi: { public: state.menu } }))
vi.mock('../src/features/miniapp-users/api', () => ({ miniappUserApi: { profile: state.profile } }))
vi.mock('../src/features/legal-documents/api', () => ({ legalDocuments: { list: state.legal } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('VITE_LINJIAN_API_BASE_URL', 'https://api.example.test')
  const storage = new Map()
  vi.stubGlobal('uni', { getStorageSync: (key: string) => storage.get(key), setStorageSync: (key: string, value: unknown) => storage.set(key, value) })
  state.session.user.id = 'account'; state.scope = 'scope'; state.listeners.forEach(listener => listener())
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers() })

it('rejects foreign, future, malformed and expired snapshots without renewing their age', () => {
  vi.useFakeTimers(); vi.setSystemTime(500)
  const cache = createDisplaySnapshots('test', 100, (value): value is string => typeof value === 'string')
  cache.write('account', 'name')
  expect(cache.read('other')).toBeUndefined()
  vi.setSystemTime(550)
  expect(cache.read('account')?.savedAt).toBe(500)
  vi.setSystemTime(499)
  expect(cache.read('account')).toBeUndefined()
  vi.setSystemTime(600)
  expect(cache.read('account')).toBeUndefined()
  uni.setStorageSync('test', [{ scope: 'account', savedAt: 600, value: {} }])
  expect(cache.read('account')).toBeUndefined()
})

it('keeps the default directory and at most four account-scoped searches without persisting extra fields', () => {
  const choice = { id: 'school-id', name: '大学', latitude: 28 }
  schoolDirectoryDisplay('account', 'school', '').write([choice], true)
  for (const query of ['A', 'B', 'C', 'D', 'E']) schoolDirectoryDisplay('account', 'school', query).write([choice], false)
  expect(schoolDirectoryDisplay('account', 'school', 'A').read()).toBeUndefined()
  expect(schoolDirectoryDisplay('other', 'school', 'E').read()).toBeUndefined()
  expect(schoolDirectoryDisplay('account', 'school', '').read()?.value).toEqual({ items: [{ id: 'school-id', name: '大学' }], more: true })
})

it('shares live menu requests, caches only a projection and clears it on denial', async () => {
  state.menu.mockResolvedValueOnce({ settings: { latest_label: '最新', latest_visible: true, revision: 1 }, tags: [] })
  const first = readHomeMenu('school')
  expect(readHomeMenu('school')).toBe(first)
  await first
  expect(cachedHomeMenu('school')?.value).toEqual({ settings: { latest_label: '最新', latest_visible: true }, tags: [] })
  state.menu.mockRejectedValueOnce({ status: 403 })
  await expect(readHomeMenu('school')).rejects.toEqual({ status: 403 })
  expect(cachedHomeMenu('school')).toBeUndefined()
})

it('does not let a late profile read replace the saved avatar', async () => {
  let finish!: (profile: { nickname: string; avatar_url: string }) => void
  state.profile.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const request = readProfileDisplay()
  expect(readProfileDisplay()).toBe(request)
  updateProfileDisplay({ nickname: '新昵称', avatar_url: '/new' })
  finish({ nickname: '旧昵称', avatar_url: '/old' })
  await expect(request).resolves.toEqual({ nickname: '新昵称', avatar_url: '/new' })
  expect(cachedProfileDisplay()?.avatar_url).toBe('/new')
  state.session.user.id = 'other'
  expect(cachedProfileDisplay()).toBeUndefined()
})

it('isolates the legal directory by origin and overwrites it with an empty result', async () => {
  state.legal.mockResolvedValueOnce([{ kind: 'privacy_policy', content: 'not stored' }]).mockResolvedValueOnce([])
  const request = readLegalDirectory()
  expect(readLegalDirectory()).toBe(request)
  await request
  expect(cachedLegalDirectory()?.value).toEqual([{ kind: 'privacy_policy' }])
  vi.stubEnv('VITE_LINJIAN_API_BASE_URL', 'https://other.example.test')
  expect(cachedLegalDirectory()).toBeUndefined()
  vi.stubEnv('VITE_LINJIAN_API_BASE_URL', 'https://api.example.test')
  await readLegalDirectory()
  expect(cachedLegalDirectory()?.value).toEqual([])
})
