import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SchoolPermissionsContext } from '../workspace/permissions-context'
import { selectOption } from '../../../test/select-option'
import { ApiError, serviceApi, type OperationReport } from './api'
import { OperationReports } from './reports'

vi.mock('./api', async importOriginal => ({ ...await importOriginal<typeof import('./api')>(), serviceApi: { report: vi.fn(), readReport: vi.fn(), exportReport: vi.fn() } }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }) as unknown as MediaQueryList)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })

const schools = [{ id: 'school-a', name: '甲学校' }, { id: 'school-b', name: '乙学校' }]
const scope = (school?: string, permission = ['operation.report.read']) => <SchoolPermissionsContext.Provider value={{ platform: !school, effective: permission }}>
  <OperationReports school={school} schools={schools} />
</SchoolPermissionsContext.Provider>
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const tab = (name: string) => screen.getByRole('tab', { name })
const results = () => within(screen.getByRole('region', { name: '报表结果' }))
const changeDate = (label: string, date: string) => fireEvent.change(screen.getByLabelText(label), { target: { value: date } })
const dateRange = (start: string, end = start) => { changeDate('开始日', start); changeDate('结束日（含）', end) }
const generate = () => fireEvent.click(button('生成报告'))

function fixture(id: string, title: string, options: { placement?: string; empty?: boolean; partial?: boolean; total?: number; page?: number; channel?: string } = {}): OperationReport {
  const day = '2026-12-31'
  const views = options.channel ? 0 : 15
  return { id, report: {
    starts_at: '2026-12-30T16:00:00Z', ends_at: '2026-12-31T16:00:00Z', timezone: 'Asia/Shanghai',
    coverage: { available_from: '2026-11-01T16:00:00Z', requested_from: '2026-12-30T16:00:00Z', notice: '历史范围', partial: options.partial ?? false },
    notice: '访问阶段成功不代表成交。',
    pagination: { size: 1, page: options.page ?? 1, total: options.total ?? (options.empty ? 0 : 1) },
    summary: { views: options.empty ? 0 : 310, clicks: options.empty ? 0 : 20, ctr: options.empty ? null : 20 / 310 },
    trends: options.empty ? [] : [{ day, views: 310, clicks: 20, ctr: 20 / 310 }],
    rows: options.empty ? [] : [{ day, school_id: 'school-a', resource_id: 'resource', channel: options.channel ?? '', target_version: options.channel ? 'v2' : '', dimension_key: 'key',
      dimensions: { title, kind: 'resource', placement: options.placement ?? 'home_banner' }, views, clicks: 3, ctr: views ? 3 / views : null,
      api_success: 0, cancel: 0, fail: 0, copy_success: 2, qr_displayed: 0, unreported: 1, webview_loaded: 0, webview_failed: 0, success_rate: null, cancel_rate: null, webview_load_rate: null }],
  } }
}

it('defaults to seven complete Beijing days and translates an inclusive same-day year boundary', async () => {
  vi.setSystemTime(new Date('2026-12-31T16:10:00Z'))
  vi.mocked(serviceApi.report).mockResolvedValue(fixture('empty', '', { empty: true, partial: true }))
  render(scope())
  expect(screen.getByLabelText('开始日')).toHaveProperty('value', '2026-12-25')
  expect(screen.getByLabelText('结束日（含）')).toHaveProperty('value', '2026-12-31')
  dateRange('2026-12-31')
  generate()
  await screen.findByText('所选范围没有记录')
  expect(serviceApi.report).toHaveBeenCalledWith(undefined, '2026-12-31T00:00:00+08:00', '2027-01-01T00:00:00+08:00', { school_ids: [], placement: undefined, resource_id: undefined })
  expect(results().getByText(/部分时间没有历史数据/)).toBeTruthy()
  expect(results().getByText('无趋势数据')).toBeTruthy()
  expect(button('导出 CSV')).toHaveProperty('disabled', true)
  dateRange('2026-01-01', '2027-01-01')
  expect(button('生成报告')).toHaveProperty('disabled', true)
})

it('generates once on first activation of the default scene and once on keyboard scene change', async () => {
  vi.mocked(serviceApi.report).mockResolvedValue(fixture('empty', '', { empty: true }))
  render(scope('school-a'))
  const all = tab('全部位置')
  expect(all.getAttribute('aria-selected')).toBe('true')
  expect(serviceApi.report).not.toHaveBeenCalled()
  fireEvent.click(all)
  await screen.findByText('所选范围没有记录')
  fireEvent.click(all)
  expect(serviceApi.report).toHaveBeenCalledTimes(1)

  const banner = tab('首页横幅')
  act(() => all.focus())
  fireEvent.keyDown(all, { code: 'ArrowRight', key: 'ArrowRight' })
  expect(document.activeElement).toBe(banner)
  expect(serviceApi.report).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(banner, { code: 'Enter', key: 'Enter' })
  await screen.findByText('所选范围没有记录')
  expect(banner.getAttribute('aria-selected')).toBe('true')
  expect(serviceApi.report).toHaveBeenCalledTimes(2)
  expect(serviceApi.report).toHaveBeenLastCalledWith('school-a', expect.any(String), expect.any(String), expect.objectContaining({ placement: 'home_banner' }))
  expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
})

it('refreshes service and banner snapshots immediately, leaving draft school and dates unsubmitted', async () => {
  vi.mocked(serviceApi.report)
    .mockResolvedValueOnce(fixture('all', '全部资源', { total: 2 }))
    .mockResolvedValueOnce(fixture('banner', '活动横幅'))
    .mockResolvedValueOnce(fixture('service', '校园入口', { placement: 'home_shortcut' }))
    .mockResolvedValueOnce(fixture('detail', '图书馆', { placement: 'service_detail', channel: 'copy_link' }))
    .mockResolvedValueOnce(fixture('filtered', '学校入口'))
  vi.mocked(serviceApi.readReport).mockResolvedValue(fixture('all', '第二页资源', { total: 2, page: 2 }))
  vi.mocked(serviceApi.exportReport).mockResolvedValue(new ArrayBuffer(0))
  vi.stubGlobal('URL', class extends URL { static createObjectURL = vi.fn(() => 'blob:report'); static revokeObjectURL = vi.fn() })
  const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  render(scope())
  dateRange('2026-12-31')
  generate()
  await screen.findByText('全部资源')
  expect(results().getAllByText('310')).toHaveLength(2)
  fireEvent.click(screen.getByTitle('2'))
  await screen.findByText('第二页资源')
  expect(serviceApi.readReport).toHaveBeenCalledWith(undefined, 'all', 2, 1)
  dateRange('2026-12-01')
  await selectOption(screen.getByLabelText('统计学校'), '甲学校')
  fireEvent.click(tab('首页横幅'))
  await screen.findByText('活动横幅')
  expect(results().getByText('平台 · 全部学校')).toBeTruthy()
  expect(results().getByText(/不等于详情访问/)).toBeTruthy()
  expect(screen.queryByText('第二页资源')).toBeNull()
  fireEvent.click(tab('服务入口'))
  await screen.findByText('校园入口')
  await selectOption(screen.getByLabelText('展示位置'), '服务详情')
  const library = await screen.findByText('图书馆')
  expect(within(library.closest('tr')!).getByText('—')).toBeTruthy()
  expect(serviceApi.report).toHaveBeenNthCalledWith(4, undefined, '2026-12-31T00:00:00+08:00', '2027-01-01T00:00:00+08:00', expect.objectContaining({ placement: 'service_detail', school_ids: [] }))
  fireEvent.click(button('查看 图书馆 明细'))
  const drawer = within(await screen.findByRole('dialog'))
  expect(drawer.getByText('复制成功')).toBeTruthy()
  expect(drawer.queryByText('接口调用成功')).toBeNull()
  fireEvent.click(drawer.getByRole('button', { name: /close/i }))
  fireEvent.click(button('导出 CSV'))
  await waitFor(() => expect(download).toHaveBeenCalledOnce())
  expect(serviceApi.exportReport).toHaveBeenCalledWith(undefined, 'detail')
  generate()
  await screen.findByText('学校入口')
  expect(serviceApi.report).toHaveBeenLastCalledWith(undefined, '2026-12-01T00:00:00+08:00', '2026-12-02T00:00:00+08:00', expect.objectContaining({ school_ids: ['school-a'] }))
  expect(results().getByText('平台 · 甲学校')).toBeTruthy()
})

it('keeps school requests scoped and discards old responses after scene and school changes', async () => {
  let completeSchool!: (report: OperationReport) => void
  let completeBanner!: (report: OperationReport) => void
  vi.mocked(serviceApi.report)
    .mockReturnValueOnce(new Promise(resolve => { completeSchool = resolve }))
    .mockReturnValueOnce(new Promise(resolve => { completeBanner = resolve }))
    .mockResolvedValueOnce(fixture('current', '乙校资源'))
  const view = render(scope('school-a'))
  expect(screen.queryByLabelText('统计学校')).toBeNull()
  generate()
  expect(serviceApi.report).toHaveBeenCalledWith('school-a', expect.any(String), expect.any(String), expect.objectContaining({ school_ids: [] }))
  view.rerender(scope('school-b'))
  fireEvent.click(tab('首页横幅'))
  fireEvent.click(tab('服务入口'))
  await screen.findByText('乙校资源')
  await act(async () => { completeBanner(fixture('banner', '旧场景结果')); completeSchool(fixture('school', '旧学校结果')) })
  expect(results().getByText('本校 · 乙学校')).toBeTruthy()
  expect(screen.queryByText(/旧场景结果|旧学校结果/)).toBeNull()
  expect(screen.queryByRole('button', { name: '导出 CSV' })).toBeNull()
})

it.each([[404, '报告已过期或不可用'], [403, '运营效果权限已变更']] as const)('removes stale results after snapshot operation returns %s', async (status, message) => {
  vi.mocked(serviceApi.report).mockResolvedValue(fixture('snapshot', '可见资源', { total: 2 }))
  vi.mocked(serviceApi.readReport).mockRejectedValue(new ApiError(status, 'error', '服务端响应'))
  render(scope())
  generate()
  await screen.findByText('可见资源')
  fireEvent.click(screen.getByTitle('2'))
  await screen.findByText(new RegExp(message))
  expect(screen.queryByText('可见资源')).toBeNull()
  expect(screen.queryByRole('button', { name: '导出 CSV' })).toBeNull()
  expect(button('生成报告')).toHaveProperty('disabled', false)
})

it('clears results on revoked read permission and on failed scene generation', async () => {
  vi.mocked(serviceApi.report).mockResolvedValueOnce(fixture('live', '旧资源')).mockRejectedValueOnce(new ApiError(422, 'validation', '报表超过五万行，请缩小范围'))
  const view = render(scope('school-a'))
  generate()
  await screen.findByText('旧资源')
  fireEvent.click(tab('首页横幅'))
  await screen.findByText(/缩小日期、学校或展示位置/)
  expect(screen.queryByText('旧资源')).toBeNull()
  view.rerender(scope('school-a', []))
  expect(screen.getByText('当前账号没有运营效果读取权限')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '生成报告' })).toBeNull()
})
