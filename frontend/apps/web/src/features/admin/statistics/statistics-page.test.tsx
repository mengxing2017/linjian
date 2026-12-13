import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { StatisticsPage } from './statistics-page'
import { emptyReport } from './charts/test-fixtures'
import { statisticsApi, statisticsPermissions, type StatisticsReport, type StatisticsView } from './api'
vi.mock('./api', () => ({ statisticsPermissions: { mine: vi.fn().mockResolvedValue({effective_permissions:['statistics.school.read','statistics.school.export']}) }, statisticsApi: { report: vi.fn(), export: vi.fn(), schools: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const schools = [
  { id: 'a', name: '甲校', status: 'normal' },
  { id: 'b', name: '乙校', status: 'normal' },
]
function SearchState() {
  return <output aria-label="当前查询参数">{useLocation().search}</output>
}
function show(
  platform: boolean,
  search = '',
  view: StatisticsView = 'overview',
  schoolOptions = schools,
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/admin?view=statistics${search}`]}>
        <StatisticsPage
          view={view}
          user={{
            id: 'u',
            platform_admin: platform,
            grants: platform ? [] : [{ school_id: 'a', role: 'admin' }],
          }}
          schools={schoolOptions}
        />
        <SearchState />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
it('opens platform statistics without choosing the first school', async () => {
  vi.mocked(statisticsApi.report).mockImplementation(() => new Promise<StatisticsReport>(() => {}))
  show(true)
  await waitFor(() =>
    expect(statisticsApi.report).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ period: 'month', view: 'overview', comparison: 'none' }),
      expect.any(AbortSignal),
    ),
  )
  expect(screen.getByLabelText('学校范围')).toBeTruthy()
  expect(screen.getByLabelText('统计概览')).toBeTruthy()
  expect(statisticsApi.report).toHaveBeenCalledTimes(1)
  expect(statisticsApi.schools).not.toHaveBeenCalled()
})
it('fixes a school administrator to their authorized school', async () => {
  vi.mocked(statisticsApi.report).mockRejectedValue(new Error('统计服务暂时不可用'))
  show(false)
  await waitFor(() =>
    expect(statisticsApi.report).toHaveBeenCalledWith(
      'a',
      expect.anything(),
      expect.any(AbortSignal),
    ),
  )
  expect(screen.queryByLabelText('学校范围')).toBeNull()
  expect(screen.getByText('统计学校：甲校')).toBeTruthy()
  expect(await screen.findByText('统计服务暂时不可用')).toBeTruthy()
})
it('allows a platform administrator to open a school before selector options load', async () => {
  vi.mocked(statisticsApi.report).mockImplementation(() => new Promise<StatisticsReport>(() => {}))
  show(true, '&statistics_school=b', 'overview', [])
  await waitFor(() =>
    expect(statisticsApi.report).toHaveBeenCalledWith(
      'b',
      expect.objectContaining({ view: 'overview' }),
      expect.any(AbortSignal),
    ),
  )
  expect(screen.queryByText('无权查看该学校统计，请选择有管理授权的学校。')).toBeNull()
  expect(screen.getByLabelText('学校范围')).toBeTruthy()
})
it('keeps platform scope controls available when a direct-linked school is absent from the list', async () => {
  vi.mocked(statisticsApi.report).mockRejectedValue(new Error('学校不存在'))
  show(true, '&statistics_school=outside-list')
  expect(await screen.findByText('学校不存在')).toBeTruthy()
  expect(statisticsApi.report).toHaveBeenCalledWith(
    'outside-list',
    expect.anything(),
    expect.any(AbortSignal),
  )
  expect(screen.queryByText('无权查看该学校统计，请选择有管理授权的学校。')).toBeNull()
  expect(screen.getByLabelText('学校范围')).toBeTruthy()
})
it('does not request another school through a forged statistics URL', () => {
  show(false, '&statistics_school=b')
  expect(statisticsApi.report).not.toHaveBeenCalled()
  expect(screen.getByText('无权查看该学校统计，请选择有管理授权的学校。')).toBeTruthy()
})

it('renders the summary before the default trend and loads only the selected trend family', async () => {
  const report = emptyReport()
  let finishTrend: (report: StatisticsReport) => void = () => {}
  vi.mocked(statisticsApi.report).mockImplementation(async (_scope, query) => {
    if (query?.view === 'overview') return { ...report, summary: { ...report.summary, posts: 1234 }, buckets: [] }
    if (query?.view === 'content') return new Promise((resolve) => { finishTrend = resolve })
    return { ...report, view: query?.view ?? 'overview' }
  })
  show(true)
  expect(await screen.findByText('1,234')).toBeTruthy()
  expect(screen.getByLabelText('正在加载趋势')).toBeTruthy()
  await waitFor(() => expect(statisticsApi.report).toHaveBeenCalledTimes(2))
  expect(vi.mocked(statisticsApi.report).mock.calls.map(([, query]) => [query?.view, query?.comparison])).toEqual([
    ['overview', 'none'], ['content', 'none'],
  ])
  finishTrend({ ...report, view: 'content', as_of: '2026-11-17T16:00:00Z' })
  expect(await screen.findByRole('figure', { name: '新增帖子趋势' })).toBeTruthy()
  expect(screen.getByText(/摘要截至 2026\/11\/17 00:00/)).toBeTruthy()
  expect(screen.getByText(/趋势截至 2026\/11\/18 00:00/)).toBeTruthy()
  expect(screen.getByText('所选期间可用指标均为 0。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /新增评论/ }))
  expect(screen.getByRole('figure', { name: '新增评论趋势' })).toBeTruthy()
  expect(statisticsApi.report).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: /新增注册人数/ }))
  expect(await screen.findByRole('figure', { name: '新增注册人数趋势' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /活跃注册用户数/ }))
  const activity = await screen.findByRole('figure', { name: '活跃注册用户数趋势' })
  expect(within(activity).getByText('访问采集不完整，暂无可用趋势。')).toBeTruthy()
  expect(within(activity).queryByRole('img')).toBeNull()
  expect(vi.mocked(statisticsApi.report).mock.calls.map(([, query]) => query?.view)).toEqual(['overview', 'content', 'registration', 'activity'])
  expect(screen.queryByText('查看周期明细')).toBeNull()
  expect(screen.queryByText('导出当前周期 CSV')).toBeNull()
  expect(statisticsApi.schools).not.toHaveBeenCalled()
})

it('refreshes the summary then only the selected trend, and keeps the summary on trend failure', async () => {
  const report = emptyReport()
  vi.mocked(statisticsApi.report).mockImplementation(async (_scope, query) => ({ ...report, view: query?.view ?? 'overview' }))
  show(true)
  await screen.findByRole('figure', { name: '新增帖子趋势' })
  fireEvent.click(screen.getByRole('button', { name: /新增注册人数/ }))
  await screen.findByRole('figure', { name: '新增注册人数趋势' })
  vi.mocked(statisticsApi.report).mockImplementation(async (_scope, query) => {
    if (query?.view === 'registration') throw new Error('趋势暂时不可用')
    return { ...report, view: query?.view ?? 'overview' }
  })
  const filters = screen.getByRole('group', { name: '统计筛选' })
  fireEvent.click(within(filters).getByRole('button', { name: '刷新' }))
  expect(await screen.findByText('趋势暂时不可用')).toBeTruthy()
  expect(screen.getByRole('button', { name: /新增注册人数/, pressed: true })).toBeTruthy()
  expect(vi.mocked(statisticsApi.report).mock.calls.slice(3).map(([, query]) => query?.view)).toEqual(['overview', 'registration'])
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...report, view: 'registration' })
  fireEvent.click(screen.getByRole('button', { name: /重试趋势/ }))
  expect(await screen.findByRole('figure', { name: '新增注册人数趋势' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '查看图表数据' }))
  expect(screen.getByRole('table')).toBeTruthy()
})

it('changes the overview period, keeps the indicator, and preserves filters when opening its specialty', async () => {
  const report = emptyReport()
  vi.mocked(statisticsApi.report).mockImplementation(async (_scope, query) => ({ ...report, view: query?.view ?? 'overview' }))
  show(true, '&statistics_status=normal&statistics_date=2026-11-16&statistics_start=2026-11-01&statistics_end=2026-11-16&statistics_granularity=week')
  await screen.findByRole('figure', { name: '新增帖子趋势' })
  fireEvent.click(screen.getByRole('button', { name: /新增注册人数/ }))
  await screen.findByRole('figure', { name: '新增注册人数趋势' })
  fireEvent.mouseDown(screen.getByLabelText('报表周期'))
  expect(await screen.findByText('日', { exact: true })).toBeTruthy()
  fireEvent.click(screen.getByText('年', { exact: true }))
  await waitFor(() => expect(statisticsApi.report).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ period: 'year', view: 'registration', school_status: 'normal' }), expect.any(AbortSignal)))
  expect(screen.getByRole('button', { name: /新增注册人数/, pressed: true })).toBeTruthy()
  const before = new URLSearchParams(screen.getByLabelText('当前查询参数').textContent ?? '')
  fireEvent.click(screen.getByRole('button', { name: /查看注册统计/ }))
  before.set('view', 'statistics-registration')
  expect(screen.getByLabelText('当前查询参数').textContent).toBe(`?${before}`)
})

it('does not request reports for an invalid calendar date, even when refresh is clicked', () => {
  show(true, '&statistics_period=day&statistics_date=2026-02-30')
  expect(screen.getByText(/请选择有效日期/)).toBeTruthy()
  const refresh = screen.getByRole('button', { name: '刷新' }) as HTMLButtonElement
  expect(refresh.disabled).toBe(true)
  fireEvent.click(refresh)
  expect(statisticsApi.report).not.toHaveBeenCalled()
})

it('hides the old scope while loading a new school and does not send a platform status filter', async () => {
  const report = emptyReport()
  vi.mocked(statisticsApi.report).mockImplementation(async (scope, query) => {
    if (scope === 'b') return new Promise<StatisticsReport>(() => {})
    return { ...report, view: query?.view ?? 'overview', summary: { ...report.summary, posts: 4321 } }
  })
  show(true, '&statistics_status=normal')
  await screen.findByRole('figure', { name: '新增帖子趋势' })
  expect(screen.getByText('4,321')).toBeTruthy()
  fireEvent.mouseDown(screen.getByLabelText('学校范围'))
  fireEvent.click(await screen.findByText('乙校'))
  await waitFor(() => expect(statisticsApi.report).toHaveBeenCalledWith('b', expect.objectContaining({ view: 'overview' }), expect.any(AbortSignal)))
  const schoolCalls = vi.mocked(statisticsApi.report).mock.calls.filter(([scope]) => scope === 'b')
  expect(schoolCalls.map(([, query]) => [query?.view, query?.school_status])).toEqual([['overview', undefined]])
  expect(screen.queryByText('4,321')).toBeNull()
  expect(screen.queryByRole('figure')).toBeNull()
})

it('waits for permission and does not fetch an overview or trend without read access', async () => {
  vi.mocked(statisticsPermissions.mine).mockResolvedValueOnce({
    id: 'u', school_id: 'a', username: 'operator', display_name: '运营', role: 'admin', active: true,
    mode: 'school', revision: '1', catalog_version: '1', overrides: [], effective_permissions: [],
  })
  show(false)
  expect(screen.getByText('正在检查学校统计权限…')).toBeTruthy()
  await screen.findByText('无权查看该学校统计，请选择有管理授权的学校。')
  expect(statisticsApi.report).not.toHaveBeenCalled()
})
it('renders a known-zero content trend and still reports expired exports', async () => {
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...emptyReport(), view: 'content' })
  vi.mocked(statisticsApi.export).mockRejectedValue(new Error('这份报告暂时无法导出，请刷新报告后重试'))
  show(true, '', 'content')
  expect(await screen.findByRole('figure', { name: '内容量趋势' })).toBeTruthy()
  expect(screen.getByText('所选期间可用指标均为 0。')).toBeTruthy()
  const { fireEvent } = await import('@testing-library/react')
  fireEvent.click(screen.getByText('明细与分布'))
  fireEvent.click(screen.getByRole('button', { name: '导出当前周期 CSV' }))
  expect(await screen.findByText('这份报告暂时无法导出，请刷新报告后重试')).toBeTruthy()
  expect(statisticsApi.export).toHaveBeenCalledWith(undefined, 'snapshot', 'periods')
})

it('keeps content details compact and reuses the active snapshot for local analysis and refresh', async () => {
  const report = emptyReport()
  vi.mocked(statisticsApi.report).mockResolvedValue({
    ...report,
    view: 'content',
    summary: { ...report.summary, posts: 1234, participants: 53, unknown_posts: 2 },
    coverage: { ...report.coverage, content: false },
  })
  show(true, '', 'content')
  await screen.findByRole('figure', { name: '内容量趋势' })
  const summary = screen.getByRole('region', { name: '本期核心指标' })
  expect(within(summary).getAllByRole('article')).toHaveLength(3)
  expect(within(summary).getByText('1,234')).toBeTruthy()
  expect(within(summary).getByText('53')).toBeTruthy()
  expect(screen.getByText('内容数据有缺口')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /导出/ })).toBeNull()
  fireEvent.click(screen.getByLabelText('参与人数'))
  expect(screen.getByRole('figure', { name: '参与人数趋势' })).toBeTruthy()
  fireEvent.click(screen.getByText('明细与分布'))
  expect(screen.getByRole('columnheader', { name: '小程序投稿' })).toBeTruthy()
  fireEvent.click(screen.getByLabelText('投稿来源'))
  expect(within(screen.getByRole('table', { name: '投稿来源' })).getByText('2')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('当前状态'))
  const states = screen.getByRole('table', { name: '当前状态' })
  expect(within(states).getByText('审核 · 通过')).toBeTruthy()
  expect(within(states).getByText('展示 · 可见')).toBeTruthy()
  expect(within(states).getByText('当前公开（单列）')).toBeTruthy()
  expect(screen.queryByRole('table', { name: '投稿来源' })).toBeNull()
  expect(statisticsApi.report).toHaveBeenCalledTimes(1)
  fireEvent.click(within(screen.getByRole('group', { name: '统计筛选' })).getByRole('button', { name: '刷新' }))
  await waitFor(() => expect(statisticsApi.report).toHaveBeenCalledTimes(2))
  expect(screen.getByRole('figure', { name: '参与人数趋势' })).toBeTruthy()
  expect(screen.getByRole('table', { name: '当前状态' })).toBeTruthy()
})

it('loads only a page of school rows from the snapshot and requests another page on navigation', async () => {
  const { fireEvent } = await import('@testing-library/react')
  vi.mocked(statisticsApi.report).mockResolvedValue({
    ...emptyReport(),
    view: 'schools',
    school_count: 41,
  })
  vi.mocked(statisticsApi.schools).mockResolvedValue({
    items: [
      {
        id: 'a',
        name: '甲校',
        status: 'normal',
        metrics: emptyReport().summary,
        coverage: emptyReport().coverage,
        changes: {},
      },
    ],
    page: { number: 1, size: 20, has_more: true },
  })
  show(true, '', 'schools')
  await waitFor(() =>
    expect(statisticsApi.schools).toHaveBeenCalledWith(
      'snapshot',
      { page: 1, size: 20, sort: 'posts', descending: true },
      expect.any(AbortSignal),
    ),
  )
  fireEvent.click(await screen.findByTitle(/Next Page|下一页/))
  await waitFor(() =>
    expect(statisticsApi.schools).toHaveBeenLastCalledWith(
      'snapshot',
      expect.objectContaining({ page: 2, size: 20 }),
      expect.any(AbortSignal),
    ),
  )
})
it('requests a comparison only after it is selected', async () => {
  const { fireEvent } = await import('@testing-library/react')
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...emptyReport(), view: 'content' })
  show(true, '', 'content')
  await screen.findByRole('figure', { name: '内容量趋势' })
  expect(statisticsApi.report).toHaveBeenLastCalledWith(
    undefined,
    expect.objectContaining({ view: 'content', comparison: 'none' }),
    expect.any(AbortSignal),
  )
  fireEvent.mouseDown(screen.getByLabelText('图表对比期'))
  fireEvent.click(await screen.findByText('同比'))
  await waitFor(() =>
    expect(statisticsApi.report).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({ view: 'content', comparison: 'year' }),
      expect.any(AbortSignal),
    ),
  )
})

it('switches registration modes without requests and preserves mode when refreshing the snapshot', async () => {
  const report = { ...emptyReport(), view: 'registration' as const, registration_groups: { unassigned: 1, unknown: 3 } }
  vi.mocked(statisticsApi.report).mockResolvedValue(report)
  show(true, '', 'registration')
  await screen.findByRole('figure', { name: '新增注册趋势' })
  const summary = screen.getByRole('region', { name: '本期核心指标' })
  expect(within(summary).getAllByRole('article')).toHaveLength(2)
  expect(screen.queryByRole('button', { name: /导出/ })).toBeNull()
  for (const label of ['累计注册', '新注册参与人数', '新注册参与率']) {
    fireEvent.mouseDown(screen.getByLabelText('趋势指标'))
    fireEvent.click(await screen.findByText(label, { exact: true }))
    expect(screen.getByRole('figure', { name: `${label}趋势` })).toBeTruthy()
  }
  expect(screen.getByText('本期无新增，参与率不可用。')).toBeTruthy()
  fireEvent.click(screen.getByText('明细与分布'))
  fireEvent.click(screen.getByLabelText('注册归属分布'))
  const assignment = screen.getByRole('table', { name: '注册归属分布' })
  expect(within(assignment).getByRole('row', { name: '未归属学校 1' })).toBeTruthy()
  expect(within(assignment).getByRole('row', { name: '学校归属数据缺失 3' })).toBeTruthy()
  expect(within(assignment).getByRole('row', { name: '已知学校 —' })).toBeTruthy()
  expect(statisticsApi.report).toHaveBeenCalledTimes(1)
  vi.mocked(statisticsApi.report).mockResolvedValue({
    ...report,
    id: 'fresh-snapshot',
    as_of: '2026-11-17T16:00:00Z',
  })
  fireEvent.click(screen.getByRole('button', { name: /刷\s*新/ }))
  await waitFor(() => expect(statisticsApi.report).toHaveBeenCalledTimes(2))
  await screen.findByText('截至 2026/11/18 00:00')
  expect(screen.getByRole('figure', { name: '新注册参与率趋势' })).toBeTruthy()
  expect(screen.getByRole('table', { name: '注册归属分布' })).toBeTruthy()
  expect(statisticsApi.schools).not.toHaveBeenCalled()
})

it('retains the selected comparison locally while showing cumulative registration without a comparison', async () => {
  const report = emptyReport()
  const comparisons = [{ kind: 'year', window: report.window, reason: null, metrics: report.summary, changes: {}, buckets: report.buckets }]
  vi.mocked(statisticsApi.report).mockImplementation(async (_scope, query) => ({
    ...report, view: 'registration', comparisons: query?.comparison === 'year' ? comparisons : [],
  }))
  show(true, '', 'registration')
  await screen.findByRole('figure', { name: '新增注册趋势' })
  fireEvent.mouseDown(screen.getByLabelText('图表对比期'))
  fireEvent.click(await screen.findByText('同比', { exact: true }))
  await screen.findByText('虚线为同比同期')
  fireEvent.mouseDown(screen.getByLabelText('趋势指标'))
  fireEvent.click(await screen.findByText('累计注册', { exact: true }))
  expect((screen.getByLabelText('图表对比期') as HTMLInputElement).disabled).toBe(true)
  expect(screen.queryByText('虚线为同比同期')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看图表数据' }))
  expect(screen.queryByRole('columnheader', { name: /同比/ })).toBeNull()
  fireEvent.mouseDown(screen.getByLabelText('趋势指标'))
  fireEvent.click(await screen.findByText('新增注册', { exact: true }))
  expect(screen.getByText('虚线为同比同期')).toBeTruthy()
  expect(screen.getByRole('columnheader', { name: /同比/ })).toBeTruthy()
  expect(vi.mocked(statisticsApi.report).mock.calls.map(([, query]) => query?.comparison)).toEqual(['none', 'year'])
})

it('shows only permitted registration details, with unknown cumulative data and no CSV export', async () => {
  vi.mocked(statisticsPermissions.mine).mockResolvedValueOnce({
    id: 'u', school_id: 'a', username: 'operator', display_name: '运营', role: 'admin', active: true,
    mode: 'school', revision: '1', catalog_version: '1', overrides: [], effective_permissions: ['statistics.school.read'],
  })
  const report = emptyReport()
  vi.mocked(statisticsApi.report).mockResolvedValue({
    ...report, view: 'registration', full_site: false, school_id: 'a', school_names: ['甲校'],
    summary: { ...report.summary, cumulative_registrations: null },
    coverage: { ...report.coverage, registration_base: false },
  })
  show(false, '', 'registration')
  expect(await screen.findByText('累计基数缺失或异常')).toBeTruthy()
  fireEvent.click(screen.getByText('明细与分布'))
  expect(screen.queryByLabelText('注册归属分布')).toBeNull()
  expect((screen.getByRole('button', { name: '导出当前周期 CSV' }) as HTMLButtonElement).disabled).toBe(true)
  expect(statisticsApi.export).not.toHaveBeenCalled()
})

it('removes cached charts when a refresh loses access to the school', async () => {
  const { fireEvent } = await import('@testing-library/react')
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...emptyReport(), view: 'content' })
  show(false, '', 'content')
  await screen.findByRole('figure', { name: '内容量趋势' })
  vi.mocked(statisticsApi.report).mockRejectedValue(new Error('该学校管理授权已撤销'))
  fireEvent.click(screen.getByRole('button', { name: /刷\s*新/ }))
  await screen.findByText('该学校管理授权已撤销')
  expect(screen.queryByRole('figure')).toBeNull()
})
