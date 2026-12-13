import { PermissionFixture } from '../../../test/permissions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { OperationResources } from './resources'
import { OperationFeedback } from './feedback'
import { operationsApi as api, type OperationResource } from './api'
vi.mock('./api', async importOriginal => ({ ...await importOriginal<object>(), operationsApi: { list: vi.fn(), save: vi.fn(), remove: vi.fn(), feedback: vi.fn(), feedbackDetail: vi.fn(), deleteFeedback: vi.fn() }, workspace: { list: vi.fn() } }))
vi.mock('./media-picker', () => ({ MediaPicker: () => <div>本范围图片</div> }))
class Resize { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', Resize)
Object.defineProperty(window, 'matchMedia', { writable: true, value: () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
const record: OperationResource = { id: 'ad', school_id: 'school', school_name: '本校', kind: 'banner', revision: 2, title: '校内广告', content: '', image_ref: { kind: 'asset', id: 'image' }, action: { kind: 'none' }, active: true, sort_order: 0, starts_at: null, ends_at: null, popup_strategy: 'daily', popup_interval_days: 1, image_url: null, views: 9, clicks: 3 }
beforeEach(() => { vi.clearAllMocks(); vi.mocked(api.list).mockResolvedValue({ items: [record] }) })
afterEach(cleanup)
it('keeps advanced feedback filters when folded and clears them without resetting the search', async () => {
  vi.mocked(api.feedback).mockResolvedValue({ items: [] })
  show(<OperationFeedback school="school" canDelete={false} />)
  const summary = screen.getByText('更多筛选')
  const details = summary.closest('details')!
  expect(details.open).toBe(false)
  details.open = true
  fireEvent.change(screen.getByLabelText('正文查询'), { target: { value: '建议' } })
  fireEvent.change(screen.getByLabelText('联系方式查询'), { target: { value: '联络人' } })
  details.open = false
  expect(summary.textContent).toContain('已应用 1 项')
  expect(screen.getByLabelText('联系方式查询')).toHaveProperty('value', '联络人')
  fireEvent.click(screen.getByText('清除更多筛选', { selector: '.admin-feedback-collapsed-clear span' }))
  expect(summary.textContent).toBe('更多筛选')
  await waitFor(() => expect(api.feedback).toHaveBeenLastCalledWith('school', expect.objectContaining({ search: '建议', contact: undefined, page: 1 }), expect.any(AbortSignal)))
})
const bannerGrants = ['operation.banner.read', 'operation.banner.create', 'operation.banner.update', 'operation.banner.delete']
function show(node: React.ReactNode, role = 'admin', grants: string[] = bannerGrants) { render(<PermissionFixture role={role} grants={grants}><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider></PermissionFixture>) }
it('shows all banner business columns with only explicitly granted read permission', async () => {
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin={false} module="home-banners" />, 'operator', ['operation.banner.read'])
  await screen.findByText('校内广告')
  expect(screen.getAllByRole('columnheader').map(v => v.textContent)).toEqual(['标题', '所属学校', '图片', '点击后去哪里', '目标内容', '状态', '开始展示时间（本地）', '结束展示时间（本地）', '曝光量', '点击量', '操作'])
  expect(screen.queryByRole('button', { name: /^添\s*加$/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /删\s*除/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('名称查询'), { target: { value: '迎新' } })
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith('school', 'home-banners', expect.objectContaining({ search: '迎新', page: 1 }), expect.any(AbortSignal)))
})
it('preserves an editor and its revision after a conflicting save', async () => {
  vi.mocked(api.save).mockRejectedValue(new Error('版本冲突，请刷新'))
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin module="home-banners" />)
  fireEvent.click(within((await screen.findByText('校内广告')).closest('tr')!).getByRole('button', { name: /编\s*辑/ }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('标题'), { target: { value: '新的标题' } })
  fireEvent.click(dialog.getByRole('button', { name: /^保\s*存$/ }))
  await dialog.findByText('版本冲突，请刷新')
  expect(dialog.getByLabelText('标题')).toHaveProperty('value', '新的标题')
  expect(api.save).toHaveBeenCalledWith('school', 'home-banners', expect.objectContaining({ title: '新的标题', revision: 2 }), 'ad')
})
it('saves without requiring a preview and keeps preview optional', async () => {
  vi.mocked(api.save).mockResolvedValue(record)
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin module="home-banners" />)
  fireEvent.click(within((await screen.findByText('校内广告')).closest('tr')!).getByRole('button', { name: /编\s*辑/ }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '预览效果' }))
  expect(api.save).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1))
})
it('keeps start and end display times in one field pair for QR codes', async () => {
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin module="group-qrcodes" />)
  fireEvent.click(within((await screen.findByText('校内广告')).closest('tr')!).getByRole('button', { name: /编\s*辑/ }))
  const dialog = within(await screen.findByRole('dialog'))
  const start = dialog.getByText('开始展示时间（本地）').closest('.form-pair')
  expect(start).toBeTruthy()
  expect(start?.textContent).toContain('结束展示时间')
})
it('keeps feedback status read only and shows its explicit type', async () => {
  const f = { id: 'f', school_id: 'school', account_id: 'u', school_name: '本校', reporter_name: '用户', feedback_type: 'bug_report', content: '问题反馈', contact: '', images: [], state: 'dismissed', submitted_ip: null, revision: 1, created_at: '2026-11-10T00:00:00Z', updated_at: '2026-11-10T00:00:00Z' } as const
  vi.mocked(api.feedback).mockResolvedValue({ items: [{ ...f, images: [] }] })
  vi.mocked(api.feedbackDetail).mockResolvedValue({ ...f, images: [] })
  show(<OperationFeedback school="school" canDelete={false} />)
  expect(await screen.findByText('bug反馈')).toBeTruthy()
  expect(screen.queryByRole('columnheader', { name: 'IP' })).toBeNull()
  expect(screen.getByText('已驳回')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /删\s*除/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /详\s*情/ }))
  expect(await screen.findByText('IP：未记录')).toBeTruthy()
})

it('lets an explicitly authorized school operator manage banners with a real 3:1 preview and clear quota errors', async () => {
  vi.mocked(api.save).mockRejectedValue(new Error('当前范围最多配置 9 条首页广告，请先删除不再使用的广告'))
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin={false} module="home-banners" />, 'operator')
  await screen.findByText('校内广告')
  expect(screen.getByRole('button', { name: /^添\s*加$/ })).toBeTruthy()
  const row = screen.getByText('校内广告').closest('tr')!
  expect(within(row).getByRole('button', { name: /删\s*除/ })).toBeTruthy()
  fireEvent.click(within(row).getByRole('button', { name: /编\s*辑/ }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '预览效果' }))
  const image = dialog.getByAltText('广告横幅预览')
  expect(image.style.objectFit).toBe('contain')
  expect(image.closest('[style*="aspect-ratio"]')?.getAttribute('style')).toContain('aspect-ratio: 3')
  expect(dialog.getByText(/站内跳转由独立/)).toBeTruthy()
  fireEvent.click(dialog.getByRole('button', { name: /^保\s*存$/ }))
  await dialog.findByText('当前范围最多配置 9 条首页广告，请先删除不再使用的广告')
  expect(dialog.getByLabelText('标题')).toHaveProperty('value', '校内广告')
  expect(api.save).toHaveBeenCalledWith('school', 'home-banners', expect.any(Object), 'ad')
})

it.each(['admin', 'operator'])('does not grant banner configuration to the %s role alone', async role => {
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin={role === 'admin'} module="home-banners" />, role, [])
  await screen.findByText('尚未获得此项权限，请联系平台管理员授权。')
  expect(api.list).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: /^添\s*加$/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /编\s*辑/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /删\s*除/ })).toBeNull()
})
