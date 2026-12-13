import { Alert, Button, Card, Collapse, Skeleton, Tag } from 'antd'
import { RightOutlined } from '@ant-design/icons'
import type { StatisticsReport } from './api'
import { ChartCard } from './charts/chart-card'
import { trendModel } from './charts/chart-model'
import { formatValue, metricNames, metricUnit, shanghai } from './metrics'
import { coverageReasons, titles } from './views'

export const overviewViews = {
  posts: 'content',
  comments: 'content',
  registrations: 'registration',
  active_users: 'activity',
} as const
export type OverviewMetric = keyof typeof overviewViews
export type OverviewView = (typeof overviewViews)[OverviewMetric]

const overviewMetrics: OverviewMetric[] = ['posts', 'comments', 'registrations', 'active_users']
const granularities: Record<string, string | undefined> = { hour: '按小时', day: '按日', week: '按周', month: '按月' }

function metricStatus(report: StatisticsReport, metric: OverviewMetric) {
  const coverage = report.coverage
  const value = report.summary[metric]
  if (metric === 'active_users' && !coverage.activity) return { text: '访问采集不完整', warning: true }
  if (metric === 'registrations' && value == null && !coverage.registration_assignment)
    return { text: '注册学校归属缺失', warning: true }
  if (value == null) return { text: '暂无可用数据', warning: true }
  if ((metric === 'posts' || metric === 'comments') && !coverage.content)
    return { text: '内容数据有缺口，仅含已有记录', warning: true }
  if (metric === 'registrations' && !coverage.registration)
    return { text: '注册数据有缺口，仅含已有记录', warning: true }
  return value === 0 ? { text: '本期无记录', warning: false } : undefined
}

export function OverviewPanel({ report, metric, onMetric, trend, trendError, retryTrend, onOpenView }: {
  report: StatisticsReport
  metric: OverviewMetric
  onMetric: (metric: OverviewMetric) => void
  trend?: StatisticsReport
  trendError: Error | null
  retryTrend: () => void
  onOpenView: (view: OverviewView) => void
}) {
  const target = overviewViews[metric]
  const title = `${metricNames[metric]}趋势`
  const detail = <Button type="link" className="statistics-overview-detail" onClick={() => onOpenView(target)}>
    查看{titles[target]} <RightOutlined />
  </Button>
  const reasons = [...new Set([...coverageReasons(report, 'overview'), ...report.coverage.reasons])]
  const scope = report.full_site ? '全站' : report.school_id
    ? report.school_names[0] ?? '所选学校'
    : '全站（已筛选）'
  const model = trend ? trendModel(trend, title, [metric], 'none', false) : undefined
  if (model && trend) {
    model.description = `${granularities[trend.granularity] ?? '按时段'} · ${metricUnit(metric)} · 趋势截至 ${shanghai(trend.as_of)}（北京时间）`
    if (metric === 'active_users') model.description += ' · 时段人数不可相加为本期人数'
    if (model.zoom) model.description += ' · 默认显示最近 60 个时段'
    if (trend.buckets.length && model.series.every((series) => series.data.every((point) => point == null))) {
      model.emptyMessage = metric === 'active_users' && !trend.coverage.activity
        ? '访问采集不完整，暂无可用趋势。'
        : '所选指标暂无可用趋势。'
    }
  }
  return (
    <>
      <div className="statistics-overview-meta" role="status">
        <span>{scope}</span>
        <span>{shanghai(report.window.start_at)} 至 {shanghai(report.window.actual_end_at)} · 北京时间</span>
        {report.window.state === 'in_progress' && <Tag color="blue">进行中</Tag>}
        <span>摘要截至 {shanghai(report.as_of)}</span>
      </div>
      <section className="statistics-overview-metrics" aria-label="核心指标：选择一项查看趋势">
        {overviewMetrics.map((key) => {
          const value = report.summary[key]
          const status = metricStatus(report, key)
          return <button type="button" key={key} className="statistics-overview-metric" aria-pressed={key === metric} onClick={() => onMetric(key)}>
            <span className="statistics-overview-metric-name">{metricNames[key]}</span>
            <span className="statistics-overview-metric-value">{formatValue(value)}</span>
            {value != null && <span className="statistics-overview-metric-unit">{metricUnit(key)}</span>}
            {status && <span className={status.warning ? 'statistics-overview-warning' : 'statistics-overview-note'}>{status.text}</span>}
          </button>
        })}
      </section>
      <section aria-label="指标趋势" aria-busy={!trend && !trendError}>
        {model ? (
          <ChartCard model={model} compact extra={detail} />
        ) : (
          <Card size="small" title={<h3>{title}</h3>} extra={detail} className="linjian-statistics-card linjian-statistics-card-compact">
            <div className="statistics-overview-trend-placeholder">
              {trendError ? <Alert type="warning" title="趋势加载失败" description={trendError.message}
                action={<Button onClick={retryTrend}>重试趋势</Button>} /> : <div role="status" aria-label="正在加载趋势"><Skeleton active /></div>}
            </div>
          </Card>
        )}
      </section>
      <Collapse className="statistics-overview-rules" items={[{
        key: 'definitions',
        label: reasons.length ? '数据口径与缺口说明' : '数据口径',
        children: <>
          {reasons.length > 0 && <ul>{reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
          <p>新增帖子含仿真发帖，按实际创建时间统计；内容参与人数排除模拟账号。投稿来源构成可在内容统计查看。</p>
          <p>注册按注册时的学校归属统计；访问活跃按行为学校归属，全站按账号去重。</p>
          <p>0 表示已知无记录；— 表示不可用；尚未发生的时段留空。</p>
        </>,
      }]} />
    </>
  )
}
