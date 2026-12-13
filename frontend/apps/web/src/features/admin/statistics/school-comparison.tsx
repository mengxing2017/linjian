import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Collapse, Select, Table, Tag } from 'antd'
import { ApiError, statisticsApi, type SchoolRow, type StatisticsReport, type StatisticsView } from './api'
import { formatValue, metricNames, metricUnit, shanghai } from './metrics'
import './school-comparison.css'

const metrics = ['posts', 'comments', 'participants', 'registrations', 'cumulative_registrations', 'active_users'] as const
type Metric = typeof metrics[number]
type Order = 'desc' | 'asc' | 'name-asc' | 'name-desc'
export type SchoolSnapshotIssue = 'expired' | 'forbidden'
const pageSize = 20
const metricOptions = metrics.map((value) => ({ value, label: value === 'active_users' ? '访问活跃人数' : metricNames[value] }))
const orderOptions: { value: Order; label: string }[] = [
  { value: 'desc', label: '指标降序' }, { value: 'asc', label: '指标升序' },
  { value: 'name-asc', label: '校名升序' }, { value: 'name-desc', label: '校名降序' },
]

export function schoolSnapshotIssue(error: unknown): SchoolSnapshotIssue | undefined {
  if (!(error instanceof ApiError)) return undefined
  if (error.status === 401 || error.status === 403) return 'forbidden'
  if ([404, 410].includes(error.status) || (error.status === 422 && error.message.includes('请刷新报告'))) return 'expired'
}

function coverageNote(metric: Metric, coverage: SchoolRow['coverage'], value?: number | null) {
  if (metric === 'active_users' && !coverage.activity) return '活跃采集不完整'
  if ((metric === 'registrations' || metric === 'cumulative_registrations') && !coverage.registration_assignment) return '注册学校归属缺失'
  if (metric === 'cumulative_registrations' && !coverage.registration_base) return '累计注册基数缺失或异常'
  if (metric === 'registrations' && !coverage.registration) return '部分注册记录缺失或异常'
  if (['posts', 'comments', 'participants'].includes(metric) && !coverage.content) return '内容采集不完整'
  if (value === null) return '指标不可用'
}

type Props = {
  report?: StatisticsReport
  userId: string
  refreshing: boolean
  exporting: boolean
  snapshotIssue?: SchoolSnapshotIssue
  onRefresh: () => void
  onExport: () => void
  onSchool: (id: string, view: StatisticsView) => void
}

export function SchoolComparison({ report, ...props }: Props) {
  const [metric, setMetric] = useState<Metric>('posts')
  const [order, setOrder] = useState<Order>('desc')
  const [expanded, setExpanded] = useState(false)
  if (!report) return null

  return <SchoolRanking key={report.id} {...props} report={report} metric={metric} order={order} expanded={expanded}
    onMetric={setMetric} onOrder={setOrder} onExpanded={setExpanded} />
}

function SchoolRanking({ report, userId, refreshing, exporting, snapshotIssue, onRefresh, onExport, onSchool,
  metric, order, expanded, onMetric, onOrder, onExpanded }: Omit<Props, 'report'> & {
  report: StatisticsReport
  metric: Metric
  order: Order
  expanded: boolean
  onMetric: (value: Metric) => void
  onOrder: (value: Order) => void
  onExpanded: (value: boolean) => void
}) {
  const [page, setPage] = useState(1)
  const [rowIssue, setRowIssue] = useState<SchoolSnapshotIssue>()
  const sort = order.startsWith('name') ? 'name' : metric
  const descending = order.endsWith('desc')
  const pagination = { page, size: pageSize, sort, descending }
  const schoolQuery = useQuery({
    queryKey: ['linjian', 'statistics', userId, 'school-rows', report.id, pagination],
    queryFn: async ({ signal }) => {
      try {
        return await statisticsApi.schools(report.id, pagination, signal)
      } catch (error) {
        const issue = schoolSnapshotIssue(error)
        if (issue && !signal.aborted) setRowIssue(issue)
        throw error
      }
    },
    enabled: !refreshing && !snapshotIssue && !rowIssue,
    retry: false,
    staleTime: 60000,
  })
  const issue = snapshotIssue ?? rowIssue ?? schoolSnapshotIssue(schoolQuery.error)
  const rows = issue || schoolQuery.error ? [] : schoolQuery.data?.items ?? []
  const maximum = Math.max(0, ...rows.map((row) => row.metrics[metric] ?? 0))
  const start = (page - 1) * pageSize
  const range = page === 1 && order === 'desc' && rows.every((row) => row.metrics[metric] != null)
    ? `前 ${rows.length} 所` : `本页第 ${start + 1}–${start + rows.length} 所`
  const label = (key: Metric) => `${metricOptions.find((item) => item.value === key)?.label ?? metricNames[key]}（${metricUnit(key)}）`
  const note = coverageNote(metric, report.coverage)
  const target = metric === 'active_users' ? 'activity' : metric === 'registrations' || metric === 'cumulative_registrations' ? 'registration' : 'content'
  const pageCount = Math.max(1, Math.ceil(report.school_count / pageSize))
  const refresh = () => onRefresh()

  if (issue === 'forbidden') return <Alert type="error" title="学校对比权限已变更，无法查看或导出此快照。" />
  if (issue === 'expired') return <Alert type="warning" title="统计快照已过期，请刷新后查看。"
    action={<Button loading={refreshing} onClick={refresh}>刷新快照</Button>} />

  return <>
    <div className="statistics-compact-meta" role="status">
      <span>{shanghai(report.window.start_at)} 至 {shanghai(report.window.actual_end_at)} · 北京时间</span>
      {report.window.state === 'in_progress' && <Tag color="blue">进行中</Tag>}
      <span>截至 {shanghai(report.as_of)}</span>
      {note && <Tag color="warning">{note}</Tag>}
    </div>
    <section className="statistics-school-ranking" aria-label="学校榜单">
      <div className="statistics-school-heading">
        <div><h3>学校榜单</h3><span className="statistics-school-note" role="status">{rows.length ? `${range} / 共 ${report.school_count} 所` : ''}</span></div>
        <div className="statistics-school-controls">
          <Select<Metric> aria-label="对比指标" size="small" value={metric} options={metricOptions}
            onChange={(value) => { setPage(1); onMetric(value); onOrder('desc') }} />
          <Select<Order> aria-label="排序方式" size="small" value={order} options={orderOptions}
            onChange={(value) => { setPage(1); onOrder(value) }} />
          <Checkbox checked={expanded} onChange={(event) => onExpanded(event.target.checked)}>全部指标</Checkbox>
        </div>
      </div>
      {schoolQuery.error ? <Alert type="error" title="当前页读取失败" description={schoolQuery.error.message}
        action={<Button onClick={() => void schoolQuery.refetch()}>重试本页</Button>} /> :
        <div className="statistics-school-table" role="region" aria-label="学校比较表" tabIndex={expanded ? 0 : undefined}>
          <Table<SchoolRow> rowKey="id" size="small" pagination={false} tableLayout="fixed" className={expanded ? 'statistics-school-expanded' : undefined}
            loading={refreshing || schoolQuery.isFetching} dataSource={rows}
            locale={{ emptyText: schoolQuery.isPending ? '正在加载学校榜单…' : '当前筛选下暂无学校' }}
            columns={[
              { title: '序号', key: 'index', width: 47, render: (_, __, index) => start + index + 1 },
              { title: '学校', key: 'school', rowScope: 'row', width: expanded ? 174 : undefined,
                render: (_, row) => <><button type="button" className="statistics-school-link" onClick={() => onSchool(row.id, target)}>{row.name}</button>
                  {row.status === 'hidden' && <Tag>隐藏</Tag>}</> },
              { title: label(metric), className: 'statistics-school-primary', key: metric, width: expanded ? 190 : '40%', render: (_, row) => {
                const value = row.metrics[metric]
                const reason = coverageNote(metric, row.coverage, value)
                return <><div className="statistics-school-number">
                  {value != null && value > 0 && maximum > 0 && <span className="statistics-school-bar" aria-hidden="true"><span style={{ width: `${100 * value / maximum}%` }} /></span>}
                  <strong>{formatValue(value)}</strong>
                </div>{reason && <div className="statistics-school-note">{reason}</div>}</>
              } },
              ...(expanded ? metrics.filter((key) => key !== metric).map((key) => ({ title: label(key), key, width: 118,
                render: (_: unknown, row: SchoolRow) => <>{formatValue(row.metrics[key])}{coverageNote(key, row.coverage, row.metrics[key]) &&
                  <div className="statistics-school-note">{coverageNote(key, row.coverage, row.metrics[key])}</div>}</> })) : []),
              ...(expanded ? [{ title: '投稿来源（帖）', key: 'origins', width: 248, render: (_: unknown, { metrics: values }: SchoolRow) =>
                `小程序 ${formatValue(values.miniapp_posts)} / 后台 ${formatValue(values.web_posts)} / 模拟 ${formatValue(values.seed_posts)} / 未知 ${formatValue(values.unknown_posts)}` }] : []),
            ]} />
        </div>}
      {!!rows.length && <p className="statistics-school-legend statistics-school-note">条长仅与当前页最大已知值比较；0 为已知无记录，— 为不可用。</p>}
      {report.school_count > 0 && <div className="statistics-school-pager">
        <span className="statistics-school-note">第 {page} / {pageCount} 页 · 每页 20 所</span>
        <div className="statistics-school-controls">
          <Button size="small" disabled={page <= 1 || refreshing || schoolQuery.isFetching} onClick={() => setPage(page - 1)}>上一页</Button>
          <Button size="small" disabled={page >= pageCount || refreshing || schoolQuery.isFetching} onClick={() => setPage(page + 1)}>下一页</Button>
        </div>
      </div>}
    </section>
    <Collapse items={[{ key: 'rules', label: '导出与数据口径', children: <>
      <p>CSV 导出当前筛选快照中的全部学校，不受分页和显示列限制。</p>
      <Button size="small" loading={exporting} disabled={refreshing} onClick={onExport}>导出全部学校 CSV</Button>
      <p>人数按学校分别去重，不能将各校人数相加作为全站人数。新增帖子包含仿真发帖；投稿来源分项在「全部指标」中查看。</p>
      <p>覆盖、归属或基数缺失时，受影响的指标可能不完整或不可用。榜单序号为排序后的位置，并非并列名次。</p>
    </> }]} />
  </>
}
