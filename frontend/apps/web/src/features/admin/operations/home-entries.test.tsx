import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { selectOption } from '../../../test/select-option'
import { SchoolPermissionsContext } from '../workspace/permissions-context'
import { HomeEntryManagement } from './home-entries'
import { operationsApi } from './api'

vi.mock('./api', () => ({ operationsApi: { homeEntries: vi.fn(), homeEntryIcons: vi.fn(), postOptions: vi.fn(), publishHomeEntries: vi.fn() } }))
vi.mock('./media-picker', () => ({ MediaPicker: () => null }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('does not load management data with old school grants', () => {
  vi.clearAllMocks()
  render(<SchoolPermissionsContext.Provider value={{ platform: false, effective: ['operation.home_entry.read', 'operation.home_entry.publish'] }}>
    <HomeEntryManagement school="school" />
  </SchoolPermissionsContext.Provider>)
  expect(screen.getByText('首页快捷入口仅限平台管理员管理')).toBeTruthy()
  expect(operationsApi.homeEntries).not.toHaveBeenCalled()
  expect(operationsApi.homeEntryIcons).not.toHaveBeenCalled()
})

it('publishes a trimmed short link and retires the old home target', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }))
  const legacy = { id: 'legacy', title: '回到首页', icon_key: 'star', active: true, promoted: false, starts_at: null, ends_at: null, action: { kind: 'internal_page' as const, page: 'feed' as const, object_id: null } }
  const data = { id: 'school', server_time: '2026-12-15T00:00:00Z', config: { revision: 1, carousel: { autoplay: true, interval_seconds: 5 }, items: [legacy] } }
  vi.mocked(operationsApi.homeEntries).mockResolvedValue(data)
  vi.mocked(operationsApi.homeEntryIcons).mockResolvedValue({ id: 'school', items: [] })
  vi.mocked(operationsApi.postOptions).mockResolvedValue({ items: [] })
  vi.mocked(operationsApi.publishHomeEntries).mockResolvedValue(data)
  render(<SchoolPermissionsContext.Provider value={{ platform: true, effective: [] }}>
    <QueryClientProvider client={new QueryClient()}><HomeEntryManagement school="school" /></QueryClientProvider>
  </SchoolPermissionsContext.Provider>)
  expect(await screen.findByText('首页目标已停用')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '新增入口' }))
  const drawer = within(await screen.findByRole('dialog'))
  fireEvent.change(drawer.getByLabelText('入口名称'), { target: { value: '校园服务' } })
  const action = drawer.getByRole('combobox', { name: '点击动作' })
  await selectOption(action, '本小程序页面')
  expect(drawer.getByText('帖子详情')).toBeTruthy()
  fireEvent.click(drawer.getByRole('button', { name: '保存到列表' }))
  expect(drawer.getByText('请选择目标帖子')).toBeTruthy()
  await selectOption(action, '其他小程序')
  expect(drawer.queryByLabelText('已审核小程序目标')).toBeNull()
  const link = drawer.getByRole('textbox', { name: '微信小程序短链' })
  fireEvent.change(link, { target: { value: 'https://example.com' } })
  fireEvent.click(drawer.getByRole('button', { name: '保存到列表' }))
  expect(drawer.getByText('请粘贴从微信小程序菜单复制的短链')).toBeTruthy()
  fireEvent.change(link, { target: { value: ' mp://FixtureToken ' } })
  fireEvent.click(drawer.getByRole('button', { name: '保存到列表' }))
  fireEvent.click(screen.getByRole('button', { name: '发布列表' }))
  await waitFor(() => expect(operationsApi.publishHomeEntries).toHaveBeenCalledWith('school', expect.objectContaining({
    items: [{ ...legacy, active: false }, expect.objectContaining({ action: { kind: 'mini_program', short_link: 'mp://FixtureToken' } })],
  })))
})
