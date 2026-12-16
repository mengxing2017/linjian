import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { selectOption } from '../../../test/select-option'
import { SchoolPermissionsContext } from '../workspace/permissions-context'
import { HomeEntryManagement } from './home-entries'
import { ApiError, operationsApi, type HomeEntryInput, type HomeEntryManagement as Snapshot } from './api'

vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  operationsApi: {
    homeEntries: vi.fn(), homeEntryIcons: vi.fn(), postOptions: vi.fn(), createHomeEntry: vi.fn(), editHomeEntry: vi.fn(),
    setHomeEntryStatus: vi.fn(), orderHomeEntries: vi.fn(), saveHomeEntryCarousel: vi.fn(), previewHomeEntries: vi.fn(),
  },
}))
vi.mock('./media-picker', () => ({ MediaPicker: () => null }))

const legacy: HomeEntryInput = {
  id: 'legacy', title: '回到首页', icon_key: 'star', active: false, promoted: false, starts_at: null, ends_at: null,
  action: { kind: 'internal_page', page: 'feed', object_id: null },
}
const entry: HomeEntryInput = {
  ...legacy, id: 'entry', title: '校园活动', action: { kind: 'mini_program', short_link: 'mp://FixtureToken' },
}
function snapshot(revision: number, items = [legacy]): Snapshot {
  return {
    id: 'school', server_time: '2026-12-16T02:00:00Z', config: { revision, carousel: { autoplay: true, interval_seconds: 5 }, items },
    display_statuses: Object.fromEntries(items.map(item => [item.id, item.active ? 'displaying' : 'not_displayed'])),
  }
}
function mount() {
  render(<SchoolPermissionsContext.Provider value={{ platform: true, effective: [] }}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HomeEntryManagement school="school" />
    </QueryClientProvider>
  </SchoolPermissionsContext.Provider>)
}
const row = (title: string) => within(screen.getByRole('row', { name: new RegExp(title) }))
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name: name === '保存' ? /^保\s*存$/ : name }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }))
  vi.mocked(operationsApi.homeEntries).mockResolvedValue(snapshot(1))
  vi.mocked(operationsApi.homeEntryIcons).mockResolvedValue({ id: 'school', items: [] })
  vi.mocked(operationsApi.postOptions).mockResolvedValue({ items: [] })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('does not load management data with old school grants', () => {
  render(<SchoolPermissionsContext.Provider value={{ platform: false, effective: ['operation.home_entry.read', 'operation.home_entry.publish'] }}>
    <HomeEntryManagement school="school" />
  </SchoolPermissionsContext.Provider>)
  expect(screen.getByText('首页快捷入口仅限平台管理员管理')).toBeTruthy()
  expect(operationsApi.homeEntries).not.toHaveBeenCalled()
  expect(operationsApi.homeEntryIcons).not.toHaveBeenCalled()
})

it('saves a single stopped entry and runs enable and stop independently', async () => {
  vi.mocked(operationsApi.createHomeEntry).mockImplementation(async (_school, _revision, item) => snapshot(2, [legacy, item]))
  vi.mocked(operationsApi.setHomeEntryStatus).mockImplementation(async (_school, id, revision, active) => snapshot(revision + 1, [legacy, { ...entry, id, active }]))
  mount()
  expect(await screen.findByRole('columnheader', { name: '展示状态' })).toBeTruthy()
  expect(screen.getByText('首页目标已停用')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '发布列表' })).toBeNull()
  click('新增入口')
  const drawer = within(await screen.findByRole('dialog'))
  fireEvent.change(drawer.getByLabelText('入口名称'), { target: { value: entry.title } })
  const action = drawer.getByRole('combobox', { name: '点击动作' })
  await selectOption(action, '帖子详情')
  expect(drawer.getByRole('combobox', { name: '目标帖子' })).toBeTruthy()
  expect(drawer.queryByLabelText('站内页面')).toBeNull()
  await selectOption(action, '其他小程序')
  const link = drawer.getByRole('textbox', { name: '微信小程序短链' })
  fireEvent.change(link, { target: { value: 'https://example.com' } })
  click('保存')
  expect(drawer.getByText('请粘贴从微信小程序菜单复制的短链')).toBeTruthy()
  fireEvent.change(link, { target: { value: ' mp://FixtureToken ' } })
  click('保存')
  expect(await screen.findByText('入口已保存，当前已停止')).toBeTruthy()
  expect(operationsApi.createHomeEntry).toHaveBeenCalledWith('school', 1, expect.objectContaining({ active: false, action: entry.action }))
  const created = vi.mocked(operationsApi.createHomeEntry).mock.calls[0][2]
  fireEvent.click(row(entry.title).getByRole('button', { name: '启用' }))
  await waitFor(() => expect(row(entry.title).getByText('展示中')).toBeTruthy())
  expect(operationsApi.setHomeEntryStatus).toHaveBeenCalledWith('school', created.id, 2, true)
  fireEvent.click(row(entry.title).getByRole('button', { name: '停止' }))
  await waitFor(() => expect(row(entry.title).getByText('未展示')).toBeTruthy())
  expect(operationsApi.setHomeEntryStatus).toHaveBeenCalledWith('school', created.id, 3, false)
})

it('keeps the edit on conflict and retries with the refreshed revision', async () => {
  vi.mocked(operationsApi.homeEntries).mockResolvedValueOnce(snapshot(1, [entry])).mockResolvedValue(snapshot(2, [entry]))
  vi.mocked(operationsApi.editHomeEntry).mockRejectedValueOnce(new ApiError(409, 'conflict', '版本冲突'))
    .mockImplementation(async (_school, _revision, item) => snapshot(3, [item]))
  mount()
  await screen.findByText(entry.title)
  fireEvent.click(row(entry.title).getByRole('button', { name: '编辑' }))
  const drawer = within(await screen.findByRole('dialog'))
  const title = drawer.getByLabelText('入口名称') as HTMLInputElement
  fireEvent.change(title, { target: { value: '新活动' } })
  click('保存')
  expect(await drawer.findByText('配置已被更新，请核对最新数据后重试。')).toBeTruthy()
  expect(title.value).toBe('新活动')
  click('保存')
  expect(await screen.findByText('新活动')).toBeTruthy()
  expect(operationsApi.editHomeEntry).toHaveBeenLastCalledWith('school', 2, expect.objectContaining({ title: '新活动' }))
})

it('sorts the full list while the table is filtered and previews the saved snapshot', async () => {
  vi.mocked(operationsApi.homeEntries).mockResolvedValue(snapshot(1, [legacy, entry]))
  const sorted = snapshot(2, [entry, legacy])
  vi.mocked(operationsApi.orderHomeEntries).mockResolvedValue(sorted)
  vi.mocked(operationsApi.previewHomeEntries).mockResolvedValue({ id: 'school', revision: 2, carousel: sorted.config.carousel, items: [] })
  mount()
  await screen.findByText(entry.title)
  fireEvent.change(screen.getByRole('textbox', { name: '搜索入口名称' }), { target: { value: entry.title } })
  expect(screen.queryByText(legacy.title)).toBeNull()
  click('调整顺序')
  const drawer = within(await screen.findByRole('dialog'))
  expect(drawer.getByText(/回到首页/)).toBeTruthy()
  click(`上移 ${entry.title}`)
  click('保存')
  expect(await screen.findByText('顺序已保存')).toBeTruthy()
  expect(operationsApi.orderHomeEntries).toHaveBeenCalledWith('school', 1, [entry.id, legacy.id])
  click('首页预览')
  expect(await screen.findByText('该时段暂无可展示入口')).toBeTruthy()
  expect(operationsApi.previewHomeEntries).toHaveBeenCalledWith('school', sorted.config, '2026-12-16T10:00:00+08:00', expect.anything())
})
