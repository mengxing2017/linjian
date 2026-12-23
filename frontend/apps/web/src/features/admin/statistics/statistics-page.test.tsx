import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { StatisticsPage } from './statistics-page'
import { emptyReport } from './charts/test-fixtures'
import { ApiError, statisticsApi, statisticsPermissions, type StatisticsReport, type StatisticsView } from './api'
vi.mock('./api', async (importOriginal) => ({
  ...await importOriginal<typeof import('./api')>(),
  statisticsPermissions: { mine: vi.fn().mockResolvedValue({effective_permissions:['statistics.school.read','statistics.school.export']}) },
  statisticsApi: { report: vi.fn(), export: vi.fn(), schools: vi.fn() },
}))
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
  await screen.findByRole('button', { name: '甲校' })
  fireEvent.click(screen.getByRole('button', { name: '下一页学校对比' }))
  await waitFor(() =>
    expect(statisticsApi.schools).toHaveBeenLastCalledWith(
      'snapshot',
      expect.objectContaining({ page: 2, size: 20 }),
      expect.any(AbortSignal),
    ),
  )
})

function schoolRankingRows() {
  const report = emptyReport()
  return [
    { id: 'a', name: '甲校', status: 'normal', metrics: { ...report.summary, posts: 8 }, coverage: report.coverage, changes: {} },
    { id: 'b', name: '乙校', status: 'hidden', metrics: { ...report.summary, posts: 0 }, coverage: report.coverage, changes: {} },
    { id: 'c', name: '丙校', status: 'normal', metrics: { ...report.summary, posts: null }, coverage: report.coverage, changes: {} },
  ]
}

it('presents three columns, keeps unknown and zero distinct, and expands locally', async () => {
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...emptyReport(), view: 'schools', school_count: 3 })
  vi.mocked(statisticsApi.schools).mockResolvedValue({ items: schoolRankingRows() })
  show(true, '', 'schools')
  const table = await screen.findByRole('region', { name: '学校比较表' })
  await within(table).findByRole('button', { name: '甲校' })
  expect(within(table).getAllByRole('columnheader')).toHaveLength(3)
  expect(within(table).getByRole('row', { name: /乙校.*隐藏.*0/ })).toBeTruthy()
  expect(within(table).getByRole('row', { name: /丙校.*—.*指标不可用/ })).toBeTruthy()
  expect(table.querySelectorAll('.statistics-school-bar')).toHaveLength(1)
  expect(screen.queryByRole('figure')).toBeNull()
  expect(screen.getByText('本页第 1–3 所 / 共 3 所')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '导出全部学校 CSV' })).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: '全部指标' }))
  expect(within(table).getByRole('columnheader', { name: '投稿来源（帖）' })).toBeTruthy()
  expect(statisticsApi.schools).toHaveBeenCalledTimes(1)
})

it('keeps school sort and visible columns after refreshing onto a new snapshot', async () => {
  const report = { ...emptyReport(), view: 'schools' as const, school_count: 41 }
  vi.mocked(statisticsApi.report).mockResolvedValue(report)
  vi.mocked(statisticsApi.schools).mockResolvedValue({ items: schoolRankingRows() })
  show(true, '&statistics_status=normal', 'schools')
  await screen.findByRole('button', { name: '甲校' })
  fireEvent.mouseDown(screen.getByLabelText('对比指标'))
  fireEvent.click(await screen.findByText('访问活跃人数', { exact: true }))
  await screen.findByRole('columnheader', { name: '访问活跃人数（人）' })
  await screen.findByRole('button', { name: '甲校' })
  fireEvent.mouseDown(screen.getByLabelText('排序方式'))
  fireEvent.click(await screen.findByText('校名升序', { exact: true }))
  await screen.findByRole('button', { name: '甲校' })
  fireEvent.click(screen.getByRole('checkbox', { name: '全部指标' }))
  fireEvent.click(screen.getByRole('button', { name: '下一页学校对比' }))
  await screen.findByText('本页第 21–23 所 / 共 41 所')
  expect(statisticsApi.schools).toHaveBeenLastCalledWith('snapshot', { page: 2, size: 20, sort: 'name', descending: false }, expect.any(AbortSignal))
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...report, id: 'new-school-snapshot' })
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  await screen.findByText('本页第 1–3 所 / 共 41 所')
  expect(statisticsApi.schools).toHaveBeenLastCalledWith('new-school-snapshot', { page: 1, size: 20, sort: 'name', descending: false }, expect.any(AbortSignal))
  expect(screen.getByRole('columnheader', { name: '投稿来源（帖）' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '甲校' }))
  expect(screen.getByLabelText('当前查询参数').textContent).toContain('view=statistics-activity&statistics_school=a')
  expect(screen.getByLabelText('当前查询参数').textContent).not.toContain('statistics_status')
})

it('retries a failed page, refreshes expired snapshots, and hides a forbidden ranking', async () => {
  const report = { ...emptyReport(), view: 'schools' as const, school_count: 3 }
  vi.mocked(statisticsApi.report).mockResolvedValue(report)
  vi.mocked(statisticsApi.schools).mockRejectedValueOnce(new Error('网络超时')).mockRejectedValueOnce(new ApiError(422, 'validation', '这份报告暂时无法导出，请刷新报告后重试'))
    .mockRejectedValueOnce(new ApiError(403, 'forbidden', '权限不足'))
  show(true, '', 'schools')
  await screen.findByText('当前页读取失败')
  fireEvent.click(screen.getByRole('button', { name: '重试本页' }))
  await screen.findByText('统计快照已过期，请刷新后查看。')
  expect(statisticsApi.report).toHaveBeenCalledTimes(1)
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...report, id: 'new-school-snapshot' })
  fireEvent.click(screen.getByRole('button', { name: '刷新快照' }))
  await screen.findByText('学校对比权限已变更，无法查看或导出此快照。')
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.queryByText('导出与数据口径')).toBeNull()
})

it('blocks direct school comparison access for school administrators', async () => {
  show(false, '&statistics_school=a', 'schools')
  expect(screen.getByText('仅系统管理员可查看学校对比。')).toBeTruthy()
  expect(statisticsApi.report).not.toHaveBeenCalled()
  expect(statisticsApi.schools).not.toHaveBeenCalled()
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

function activityReport(): StatisticsReport {
  const report = emptyReport()
  return {
    ...report, view: 'activity',
    summary: { ...report.summary, active_users: 21, registered_participants: 24, participation_rate: 114.3 },
    coverage: { ...report.coverage, activity: true },
    buckets: [{ ...report.buckets[0], coverage: { ...report.coverage, activity: true },
      metrics: { ...report.summary, active_users: 4, registered_participants: 5, participation_rate: 125 } },
    { ...report.buckets[0], key: 'future', start_at: '2026-11-16T16:00:00Z', state: 'future' }],
  }
}

it('keeps activity controls local and shows raw rates alongside coverage gaps', async () => {
  const report = activityReport()
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...report, summary: emptyReport().summary, coverage: emptyReport().coverage })
  show(true, '', 'activity')
  await screen.findByRole('figure', { name: '访问活跃与内容参与人数趋势' })
  expect(screen.getByText('活跃采集不完整')).toBeTruthy()
  const summary = screen.getByRole('region', { name: '本期核心指标' })
  expect(within(summary).getAllByText('—')).toHaveLength(2)
  expect(screen.queryByText(/帖子总量含仿真发帖/)).toBeNull()
  expect(screen.queryByRole('button', { name: '导出当前周期 CSV' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查看图表数据' }))
  expect(screen.getByText(/^4人；/)).toBeTruthy()
  fireEvent.click(screen.getByRole('checkbox', { name: '访问活跃人数' }))
  expect(screen.queryByRole('columnheader', { name: '访问活跃人数' })).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: '参与率' }))
  expect(screen.getByText(/参与率超过 100%/)).toBeTruthy()
  expect(screen.getByText(/^125%/)).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: '人数' }))
  expect((screen.getByRole('checkbox', { name: '访问活跃人数' }) as HTMLInputElement).checked).toBe(false)
  expect(statisticsApi.report).toHaveBeenCalledExactlyOnceWith(undefined, expect.objectContaining({ view: 'activity', comparison: 'none' }), expect.any(AbortSignal))
})

it.each([
  ['delayed', '活跃数据仍在入库'],
  ['unverified', '活跃采集起点尚未确认'],
  ['before_coverage', '所选周期早于活跃覆盖起点或超出保留范围'],
  ['gap', '活跃数据存在采集缺口'],
] as const)('explains activity coverage status %s', async (status, message) => {
  const report = activityReport()
  const delayed = status === 'delayed'
  vi.mocked(statisticsApi.report).mockResolvedValue({
    ...report,
    summary: delayed ? report.summary : emptyReport().summary,
    coverage: { ...report.coverage, activity: delayed, activity_status: status,
      ...(delayed ? { activity_until: '2026-11-16T10:30:00Z' } : {}) },
  })
  show(true, '', 'activity')
  expect(await screen.findByText(message)).toBeTruthy()
  expect(screen.queryByText('活跃采集不完整')).toBeNull()
  if (delayed) {
    expect(screen.getByText(/^活跃数据截至/)).toBeTruthy()
    expect(screen.getByText('21')).toBeTruthy()
  } else {
    expect(within(screen.getByRole('region', { name: '本期核心指标' })).getAllByText('—')).toHaveLength(2)
  }
})

it('preserves the current activity snapshot on a failed refresh but hides it after access is revoked', async () => {
  vi.mocked(statisticsApi.report).mockResolvedValue(activityReport())
  show(false, '', 'activity')
  expect(await screen.findByText('21')).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: '参与率' }))
  fireEvent.click(screen.getByText('周期明细与导出'))
  vi.mocked(statisticsApi.report).mockRejectedValueOnce(new Error('刷新超时'))
  fireEvent.click(screen.getByRole('button', { name: '刷新' }))
  await screen.findByText('刷新超时')
  expect(screen.getByRole('figure', { name: '内容参与率趋势' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '导出当前周期 CSV' })).toBeTruthy()
  vi.mocked(statisticsApi.report).mockRejectedValueOnce(new ApiError(403, 'forbidden', '学校权限已撤销'))
  fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
  await screen.findByText('学校权限已撤销')
  expect(screen.queryByText('21')).toBeNull()
  expect(screen.queryByRole('figure')).toBeNull()
  expect(screen.queryByRole('button', { name: '导出当前周期 CSV' })).toBeNull()
  vi.mocked(statisticsApi.report).mockRejectedValueOnce(new Error('暂时无法确认权限'))
  fireEvent.click(screen.getByRole('button', { name: /重\s*试/ }))
  await screen.findByText('暂时无法确认权限')
  expect(screen.queryByRole('figure')).toBeNull()
})

it('shows known activity zero and hides the CSV action from a read-only school account', async () => {
  vi.mocked(statisticsPermissions.mine).mockResolvedValueOnce({
    id: 'u', school_id: 'a', username: 'operator', display_name: '运营', role: 'admin', active: true,
    mode: 'school', revision: '1', catalog_version: '1', overrides: [], effective_permissions: ['statistics.school.read'],
  })
  const report = activityReport()
  const zeros = { ...report.summary, active_users: 0, registered_participants: 0, participation_rate: null }
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...report, coverage: { ...report.coverage, activity_status: 'complete' }, summary: zeros, period: 'day', granularity: 'hour', buckets: [{ ...report.buckets[0], metrics: zeros }] })
  show(false, '&statistics_period=day&statistics_date=2026-11-16', 'activity')
  expect(await screen.findByText('所选期间可用指标均为 0。')).toBeTruthy()
  expect(screen.getAllByText('本期无记录')).toHaveLength(2)
  expect(screen.queryByText('本期汇总不可用')).toBeNull()
  expect(screen.queryByText('活跃采集起点尚未确认')).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: '参与率' }))
  expect(screen.getByText('本期访问活跃为 0，参与率不可用。')).toBeTruthy()
  fireEvent.click(screen.getByText('周期明细与导出'))
  expect(screen.queryByRole('button', { name: '导出当前周期 CSV' })).toBeNull()
  expect(screen.queryByRole('button', { name: '2026/11/16 00:00' })).toBeNull()
  expect(statisticsApi.report).toHaveBeenCalledExactlyOnceWith('a', expect.objectContaining({ view: 'activity', period: 'day' }), expect.any(AbortSignal))
})

it('uses the selected activity comparison and exports the current snapshot only', async () => {
  const report = activityReport()
  vi.mocked(statisticsApi.report).mockImplementation(async (_scope, query) => ({
    ...report, period: 'year', granularity: 'month', id: query?.comparison ?? 'none',
    comparisons: query?.comparison === 'previous' ? [{ kind: 'previous', reason: '自然年不支持环比', window: null, metrics: null, changes: {}, buckets: [] }] : [],
  }))
  vi.mocked(statisticsApi.export).mockRejectedValue(new Error('暂时无法导出'))
  show(true, '&statistics_period=year&statistics_date=2026-11-16&statistics_status=normal', 'activity')
  await screen.findByRole('figure', { name: '访问活跃与内容参与人数趋势' })
  fireEvent.mouseDown(screen.getByLabelText('图表对比期'))
  fireEvent.click(await screen.findByText('环比', { exact: true }))
  expect(await screen.findByText('自然年不支持环比')).toBeTruthy()
  fireEvent.click(screen.getByText('周期明细与导出'))
  fireEvent.click(screen.getByRole('button', { name: '导出当前周期 CSV' }))
  await screen.findByText('暂时无法导出')
  expect(statisticsApi.export).toHaveBeenCalledWith(undefined, 'previous', 'periods')
  fireEvent.click(screen.getByRole('button', { name: '2026/11/16 00:00' }))
  await waitFor(() => expect(statisticsApi.report).toHaveBeenLastCalledWith(undefined,
    expect.objectContaining({ view: 'activity', period: 'month', anchor_date: '2026-11-16', school_status: 'normal' }), expect.any(AbortSignal)))
})

it.each([
  ['2026-11-16', true],
  ['2024-11-16', false],
])('validates a custom activity window starting %s', async (start, valid) => {
  vi.mocked(statisticsApi.report).mockResolvedValue({ ...activityReport(), period: 'custom', granularity: 'week' })
  show(true, `&statistics_period=custom&statistics_start=${start}&statistics_end=2026-11-22&statistics_granularity=week`, 'activity')
  if (valid) {
    await screen.findByText('按周 · 人')
    expect(statisticsApi.report).toHaveBeenCalledExactlyOnceWith(undefined,
      expect.objectContaining({ view: 'activity', period: 'custom', start_date: start, granularity: 'week' }), expect.any(AbortSignal))
  } else {
    expect(await screen.findByText(/自定义范围最多 366 天/)).toBeTruthy()
    expect(statisticsApi.report).not.toHaveBeenCalled()
  }
})
