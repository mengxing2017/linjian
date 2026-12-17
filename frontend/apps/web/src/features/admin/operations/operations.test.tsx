import { PermissionFixture } from '../../../test/permissions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { OperationResources } from './resources'
import { HomePopups } from './home-popups'
import { OperationFeedback } from './feedback'
import { operationsApi as api, type OperationResource } from './api'
import { bannerTiming, nextBannerBoundary } from './home-banner-state'
import type { ComponentProps } from 'react'
import type { MediaPicker } from './media-picker'
vi.mock('./api', async importOriginal => ({ ...await importOriginal<object>(), operationsApi: { list: vi.fn(), get: vi.fn(), save: vi.fn(), remove: vi.fn(), postOptions: vi.fn(), feedback: vi.fn(), feedbackDetail: vi.fn(), deleteFeedback: vi.fn(), homePopups: vi.fn(), saveHomePopup: vi.fn(), publishHomePopup: vi.fn() }, workspace: { list: vi.fn() } }))
vi.mock('./media-picker', () => ({ MediaPicker: ({ value, onChange, renderPreview }: ComponentProps<typeof MediaPicker>) => <div>
  <button type="button" onClick={() => onChange('image')}>选择示例图片</button>
  {value && renderPreview?.({ id: value, url: '/test-image.png', width: 600, height: 400, size_bytes: 2048 })}
</div> }))
class Resize { observe() {} unobserve() {} disconnect() {} }
vi.stubGlobal('ResizeObserver', Resize)
Object.defineProperty(window, 'matchMedia', { writable: true, value: () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
const record: OperationResource = { id: 'ad', school_id: 'school', school_name: '本校', kind: 'banner', revision: 2, title: '校内广告', content: '', image_ref: { kind: 'asset', id: 'image' }, action: { kind: 'none' }, active: true, sort_order: 0, starts_at: null, ends_at: null, popup_strategy: 'daily', popup_interval_days: 1, image_url: null, views: 9, clicks: 3 }
beforeEach(() => { vi.resetAllMocks(); vi.mocked(api.list).mockResolvedValue({ items: [record] }) })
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

it('defaults to daily, offers only automatic frequencies, and publishes with the saved revision', async () => {
  const configuration = { style: 'text' as const, title: '停水通知', content: '今晚检修', image_asset_id: null,
    alt: '', action_label: '', action: { kind: 'none' as const }, priority: 0, sort_order: 0,
    starts_at: null, ends_at: null, strategy: 'daily' as const, interval_days: 1 }
  const draft = { id: 'notice', school_id: 'school', revision: 1, active: false, publication: null,
    needs_repair: false, configuration: null, draft: configuration }
  vi.mocked(api.homePopups).mockResolvedValue({ items: [] })
  vi.mocked(api.saveHomePopup).mockResolvedValue(draft)
  vi.mocked(api.publishHomePopup).mockResolvedValue({ ...draft, active: true, publication: 1, draft: null, configuration })
  show(<HomePopups school="school" platformAdmin={false} />, 'operator', ['operation.popup.read', 'operation.popup.create', 'operation.popup.update'])
  fireEvent.click(screen.getByRole('button', { name: '新建弹窗' }))
  const editor = within(await screen.findByRole('dialog'))
  expect(editor.getByRole('button', { name: '保存草稿' }).closest('.ant-drawer-footer')).toBeTruthy()
  const frequency = editor.getByRole('combobox', { name: '展示频率' })
  expect(editor.getByText('每天首次')).toBeTruthy()
  fireEvent.mouseDown(frequency)
  await screen.findByText('本次发布仅一次')
  expect(screen.queryByText('仅手动查看')).toBeNull()
  const title = editor.getByLabelText('标题')
  fireEvent.mouseDown(title)
  fireEvent.mouseDown(editor.getByRole('combobox', { name: '站内动作' }))
  await screen.findByText('打开本校公开帖子')
  expect(screen.queryByText('打开首页')).toBeNull()
  fireEvent.mouseDown(title)
  fireEvent.change(title, { target: { value: configuration.title } })
  fireEvent.change(editor.getByLabelText('正文'), { target: { value: configuration.content } })
  fireEvent.click(editor.getByRole('button', { name: '保存草稿' }))
  await editor.findByText('草稿已保存')
  expect(api.saveHomePopup).toHaveBeenCalledWith('school', 0, configuration, undefined)
  expect(api.publishHomePopup).not.toHaveBeenCalled()
  fireEvent.click(editor.getByRole('button', { name: /^发\s*布$/ }))
  await screen.findAllByText('发布「停水通知」？')
  fireEvent.click(screen.getByRole('button', { name: /^确\s*认$/ }))
  await waitFor(() => expect(api.publishHomePopup).toHaveBeenCalledWith('school', 'notice', 1, false))
})
it('shows all banner business columns with only explicitly granted read permission', async () => {
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin={false} module="home-banners" />, 'operator', ['operation.banner.read'])
  await screen.findByText('校内广告')
  expect(screen.getAllByRole('columnheader').map(v => v.textContent)).toEqual(['广告', '配置状态', '展示时间（本地）', '详情入口', '累计效果', '操作'])
  expect(screen.queryByRole('button', { name: '新建广告' })).toBeNull()
  expect(screen.queryByRole('button', { name: /删\s*除/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('搜索广告标题'), { target: { value: '迎新' } })
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith('school', 'home-banners', expect.objectContaining({ search: '迎新', page: 1 }), expect.any(AbortSignal)))
})
it('preserves an editor and its revision after a conflicting save', async () => {
  vi.mocked(api.save).mockRejectedValue(Object.assign(new Error('版本冲突，请刷新'), { status: 409 }))
  vi.mocked(api.get).mockResolvedValue({ ...record, revision: 3, title: '他人改过的标题' })
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin module="home-banners" />)
  fireEvent.click(within((await screen.findByText('校内广告')).closest('tr')!).getByRole('button', { name: /编\s*辑/ }))
  const dialog = within(await screen.findByRole('dialog', { name: '编辑广告' }))
  fireEvent.change(dialog.getByLabelText('广告标题'), { target: { value: '新的标题' } })
  fireEvent.click(dialog.getByRole('button', { name: '保存广告' }))
  await dialog.findByText('广告已变更。请重新加载并核对后再保存。')
  expect(dialog.getByLabelText('广告标题')).toHaveProperty('value', '新的标题')
  expect(dialog.getByRole('button', { name: '保存广告' })).toHaveProperty('disabled', true)
  expect(api.save).toHaveBeenCalledWith('school', 'home-banners', expect.objectContaining({ title: '新的标题', revision: 2 }), 'ad')
  fireEvent.click(dialog.getByRole('button', { name: '重新加载广告' }))
  await screen.findAllByText('放弃当前修改并重新加载广告？')
  expect(api.get).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /^确\s*认$/ }))
  await waitFor(() => expect(dialog.getByLabelText('广告标题')).toHaveProperty('value', '他人改过的标题'))
  expect(api.get).toHaveBeenCalledWith('school', 'home-banners', 'ad')
  expect(api.save).toHaveBeenCalledTimes(1)
})
it('saves without requiring a preview and keeps preview optional', async () => {
  vi.mocked(api.save).mockResolvedValue(record)
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin module="home-banners" />)
  fireEvent.click(within((await screen.findByText('校内广告')).closest('tr')!).getByRole('button', { name: /编\s*辑/ }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.getByAltText('广告横幅预览')).toBeTruthy()
  expect(api.save).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: '保存广告' }))
  await waitFor(() => expect(api.save).toHaveBeenCalledTimes(1))
})
it('requires an explicit replacement for a legacy home destination', async () => {
  vi.mocked(api.list).mockResolvedValue({ items: [{ ...record, action: { kind: 'internal_page', page: 'feed' } }] })
  vi.mocked(api.save).mockResolvedValue(record)
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin module="home-banners" />)
  fireEvent.click(within((await screen.findByText('校内广告')).closest('tr')!).getByRole('button', { name: /编\s*辑/ }))
  const dialog = within(await screen.findByRole('dialog', { name: '编辑广告' }))
  fireEvent.click(dialog.getByRole('button', { name: '保存广告' }))
  expect(await dialog.findAllByText('原小程序首页入口已停用，请重新选择详情去向')).toBeTruthy()
  expect(api.save).not.toHaveBeenCalled()
  fireEvent.mouseDown(dialog.getByRole('combobox', { name: '详情去向' }))
  fireEvent.click(screen.getAllByText('无详情入口').at(-1)!)
  fireEvent.click(dialog.getByRole('button', { name: '保存广告' }))
  await waitFor(() => expect(api.save).toHaveBeenCalledWith('school', 'home-banners', expect.objectContaining({ action: { kind: 'none' } }), 'ad'))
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

it('keeps feedback deletion in the list and out of the detail drawer', async () => {
  const f = { id: 'f', school_id: 'school', account_id: 'u', school_name: '本校', reporter_name: '用户', feedback_type: 'bug_report', content: '问题反馈', contact: '', images: [], state: 'dismissed', submitted_ip: null, revision: 1, created_at: '2026-11-10T00:00:00Z', updated_at: '2026-11-10T00:00:00Z' } as const
  vi.mocked(api.feedback).mockResolvedValue({ items: [{ ...f, images: [] }] })
  vi.mocked(api.feedbackDetail).mockResolvedValue({ ...f, images: [] })
  show(<OperationFeedback school="school" canDelete />)
  await screen.findByText('bug反馈')
  fireEvent.click(screen.getByRole('button', { name: /详\s*情/ }))
  const dialog = within(await screen.findByRole('dialog'))
  expect(dialog.queryByRole('button', { name: /删\s*除/ })).toBeNull()
})

it('lets an explicitly authorized school operator manage banners with a real 3:1 preview and clear quota errors', async () => {
  vi.mocked(api.save).mockRejectedValue(new Error('当前范围最多配置 9 条首页广告，请先删除不再使用的广告'))
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin={false} module="home-banners" />, 'operator')
  await screen.findByText('校内广告')
  expect(screen.getByRole('button', { name: '新建广告' })).toBeTruthy()
  const row = screen.getByText('校内广告').closest('tr')!
  expect(within(row).getByRole('button', { name: /删\s*除/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '新建广告' }))
  const dialog = within(await screen.findByRole('dialog'))
  fireEvent.click(dialog.getByRole('button', { name: '选择示例图片' }))
  const image = dialog.getByAltText('广告横幅预览')
  expect(image.style.objectFit).toBe('contain')
  expect(image.closest('[style*="aspect-ratio"]')?.getAttribute('style')).toContain('aspect-ratio: 3')
  expect(dialog.getByText(/预览不会保存配置或计入统计/)).toBeTruthy()
  expect(dialog.getByText('实际尺寸：600×400 px · 2 KiB')).toBeTruthy()
  expect(api.save).not.toHaveBeenCalled()
  fireEvent.change(dialog.getByLabelText('广告标题'), { target: { value: '新广告' } })
  fireEvent.click(dialog.getByRole('button', { name: '保存广告' }))
  await dialog.findByText('当前范围最多配置 9 条首页广告，请先删除不再使用的广告')
  expect(dialog.getByLabelText('广告标题')).toHaveProperty('value', '新广告')
  expect(api.save).toHaveBeenCalledWith('school', 'home-banners', expect.objectContaining({ revision: 0 }), undefined)
})

it.each(['admin', 'operator'])('does not grant banner configuration to the %s role alone', async role => {
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin={role === 'admin'} module="home-banners" />, role, [])
  await screen.findByText('尚未获得此项权限，请联系平台管理员授权。')
  expect(api.list).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: '新建广告' })).toBeNull()
  expect(screen.queryByRole('button', { name: /编\s*辑/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /删\s*除/ })).toBeNull()
})

it('derives timing with inclusive starts, exclusive ends and separate repair state', () => {
  const starts_at = '2026-12-13T07:00:00Z', ends_at = '2026-12-13T08:00:00Z'
  const start = Date.parse(starts_at), end = Date.parse(ends_at)
  const scheduled = { ...record, starts_at, ends_at }
  expect(bannerTiming(record, start)).toBe('时段内')
  expect(bannerTiming(scheduled, start - 1)).toBe('待开始')
  expect(bannerTiming(scheduled, start)).toBe('时段内')
  expect(bannerTiming({ ...scheduled, needs_repair: true }, start)).toBeNull()
  expect(bannerTiming({ ...scheduled, needs_repair: true }, end)).toBe('已到期')
  expect(bannerTiming({ ...scheduled, active: false }, end)).toBe('已隐藏')
  expect(nextBannerBoundary([scheduled], start - 1)).toBe(start)
  expect(nextBannerBoundary([scheduled], start)).toBe(end)
})

it('only applies advanced filters on submit and resets them on scope switch', async () => {
  show(<OperationResources school="school" schoolName="本校" platformAdmin={false} schoolAdmin={false} module="home-banners" />, 'operator', ['operation.banner.read'])
  await screen.findByText('校内广告')
  fireEvent.click(screen.getByRole('button', { name: '更多筛选' }))
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '详情入口' }))
  fireEvent.click(screen.getAllByText('有站内入口').at(-1)!)
  fireEvent.click(screen.getByRole('button', { name: '更多筛选' }))
  expect(api.list).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '更多筛选' }))
  fireEvent.click(screen.getByRole('button', { name: '应用筛选' }))
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith('school', 'home-banners', expect.objectContaining({ action: 'internal_page', page: 1 }), expect.any(AbortSignal)))
  fireEvent.click(screen.getByRole('button', { name: '平台默认' }))
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith('school', 'home-banners', { defaults: true, page: 1, size: 20 }, expect.any(AbortSignal)))
  expect(screen.getByText('平台默认 · 只读')).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: '查看 校内广告' }))
  const dialog = within(await screen.findByRole('dialog', { name: '查看广告' }))
  expect(dialog.queryByRole('button', { name: '保存广告' })).toBeNull()
  expect(dialog.queryByText('选择示例图片')).toBeNull()
})

it('keeps create and update independent and retries only the read after successful save', async () => {
  show(<OperationResources school="school" platformAdmin={false} schoolAdmin={false} module="home-banners" />, 'operator', ['operation.banner.read', 'operation.banner.create'])
  await screen.findByRole('button', { name: '查看 校内广告' })
  fireEvent.click(screen.getByRole('button', { name: '新建广告' }))
  const dialog = within(await screen.findByRole('dialog', { name: '新建广告' }))
  fireEvent.change(dialog.getByLabelText('广告标题'), { target: { value: '新广告' } })
  fireEvent.click(dialog.getByRole('button', { name: '选择示例图片' }))
  vi.mocked(api.save).mockResolvedValue(record)
  vi.mocked(api.list).mockRejectedValueOnce(new Error('读取失败'))
  fireEvent.click(dialog.getByRole('button', { name: '保存广告' }))
  await dialog.findByText('广告已保存，列表刷新失败，请重试读取。')
  expect(dialog.queryByRole('button', { name: '保存广告' })).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: '重试读取' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '新建广告' })).toBeNull())
  expect(api.save).toHaveBeenCalledTimes(1)
  expect(api.list).toHaveBeenCalledTimes(3)
})

it('requires refreshed records after a delete conflict instead of repeating the stale revision', async () => {
  vi.mocked(api.remove).mockRejectedValue(Object.assign(new Error('冲突'), { status: 409 }))
  show(<OperationResources school="school" schoolName="本校" platformAdmin={false} schoolAdmin module="home-banners" />)
  fireEvent.click(await screen.findByRole('button', { name: '删除 校内广告' }))
  expect(await screen.findByText('确认删除「校内广告」（本校）？')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
  await screen.findByText('广告已变更，请刷新列表并核对后再删除。')
  expect(api.remove).toHaveBeenCalledWith('school', 'home-banners', 'ad', 2)
  expect(screen.getByRole('button', { name: '删除 校内广告' })).toHaveProperty('disabled', true)
  vi.mocked(api.list).mockResolvedValue({ items: [{ ...record, revision: 3 }] })
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }))
  await waitFor(() => expect(screen.getByRole('button', { name: '删除 校内广告' })).toHaveProperty('disabled', false))
  expect(api.remove).toHaveBeenCalledTimes(1)
})

it('uses the platform endpoint for a platform administrator and does not offer school post targets', async () => {
  show(<OperationResources school="school" platformAdmin schoolAdmin module="home-banners" />, 'admin', [])
  await screen.findByText('校内广告')
  fireEvent.click(screen.getByRole('button', { name: '平台默认' }))
  await waitFor(() => expect(api.list).toHaveBeenLastCalledWith(undefined, 'home-banners', { defaults: false, page: 1, size: 20 }, expect.any(AbortSignal)))
  fireEvent.click(screen.getByRole('button', { name: '新建广告' }))
  const dialog = within(await screen.findByRole('dialog', { name: '新建广告' }))
  fireEvent.mouseDown(dialog.getByRole('combobox', { name: '详情去向' }))
  expect(screen.queryByText('小程序首页')).toBeNull()
  expect(screen.queryByText('本校帖子')).toBeNull()
  expect(api.postOptions).not.toHaveBeenCalled()
})
