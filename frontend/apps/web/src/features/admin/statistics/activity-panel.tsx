import { useState } from 'react'
import { Button, Checkbox, Collapse, Radio, Select, Tag } from 'antd'
import type { StatisticsReport } from './api'
import { ChartCard } from './charts/chart-card'
import { chartColors, trendModel } from './charts/chart-model'
import { formatValue, shanghai } from './metrics'
import { PeriodTable } from './period-panel'
import { metricGroups } from './views'
import './activity.css'

const peopleKeys = ['active_users', 'registered_participants'] as const
type PeopleKey = typeof peopleKeys[number]
const rateKey = 'participation_rate'
const names = {
  active_users: '访问活跃人数',
  registered_participants: '内容参与人数',
  participation_rate: '内容参与率',
}
const granularities: Record<string, string | undefined> = { hour: '按小时', day: '按日', week: '按周', month: '按月' }
const coverageNotes = {
  complete: undefined,
  delayed: '活跃数据仍在入库',
  unverified: '活跃采集起点尚未确认',
  before_coverage: '所选周期早于活跃覆盖起点或超出保留范围',
  gap: '活跃数据存在采集缺口',
  future: undefined,
}

export function ActivityPanel({ report, comparison, onComparison, onSelect, canExport, exporting, onExport }: {
  report?: StatisticsReport
  comparison: string
  onComparison: (value: string) => void
  onSelect: (date: string) => void
  canExport: boolean
  exporting: boolean
  onExport: () => void
}) {
  const [mode, setMode] = useState<'people' | 'rate'>('people')
  const [visible, setVisible] = useState<PeopleKey[]>([...peopleKeys])
  const [bars, setBars] = useState(false)
  if (!report) return null

  const rate = mode === 'rate'
  const keys: (keyof typeof names)[] = rate ? [rateKey] : peopleKeys.filter((key) => visible.includes(key))
  const selectedComparison = report.comparisons.find((entry) => entry.kind === comparison)
  const hasComparison = Boolean(selectedComparison?.window && selectedComparison.buckets.some(
    (bucket) => bucket.state !== 'future' && keys.some((key) => bucket.metrics[key] != null),
  ))
  const comparisonIssue = comparison === 'none' || !keys.length || hasComparison ? undefined :
    selectedComparison?.reason ?? (report.period === 'year' && comparison === 'previous' ? '自然年不提供环比。' :
      report.period === 'custom' && comparison === 'year' ? '自定义周期不提供同比。' : '所选指标暂无可用同期数据。')
  const model = trendModel(report, rate ? '内容参与率趋势' : '访问活跃与内容参与人数趋势', keys, hasComparison ? comparison : 'none', bars)
  model.series = model.series.map((entry) => {
    const key = keys.find((item) => entry.id === item || entry.id === `${item}-${comparison}`)
    return key ? {
      ...entry,
      name: `${names[key]}${entry.dashed ? `（${comparison === 'year' ? '同比' : '环比'}）` : ''}`,
      color: chartColors[key === 'registered_participants' ? 1 : 0],
    } : entry
  })
  model.description = `${granularities[report.granularity] ?? '按时段'} · ${rate ? '%' : '人'}${model.zoom ? ' · 默认显示最近 60 个时段' : ''}`
  model.emptyMessage = !keys.length ? '请选择至少一项人数指标。' : rate && report.summary.active_users === 0 ?
    '本期访问活跃为 0，参与率不可用。' : '所选时段暂无可用数据，不按零绘制。'
  const outOfRange = rate && model.series.some((entry) => entry.data.some((value) => value != null && value > 100))
  const drill = report.granularity === 'hour' ? undefined : onSelect
  const scope = report.full_site ? '全站' : report.school_id ? report.school_names[0] ?? '所选学校' : '全站（已筛选）'
  const { activity, activity_status: status, activity_until: until } = report.coverage
  const coverageNote = status ? coverageNotes[status] : !activity ? '活跃采集不完整' : undefined

  return (
    <>
      <div className="statistics-compact-meta" role="status">
        <span>{scope}</span>
        <span>{shanghai(report.window.start_at)} 至 {shanghai(report.window.actual_end_at)} · 北京时间</span>
        {report.window.state === 'in_progress' && <Tag color="blue">进行中</Tag>}
        <span>截至 {shanghai(report.as_of)}</span>
        {until && <span>活跃数据截至 {shanghai(until)}</span>}
        {coverageNote && <Tag color={status === 'delayed' ? 'blue' : 'warning'}>{coverageNote}</Tag>}
      </div>
      <section className="statistics-activity-metrics" aria-label="本期核心指标">
        {peopleKeys.map((key) => {
          const value = report.summary[key]
          return <article key={key} className="statistics-activity-metric">
            <div className="statistics-activity-label">{names[key]}</div>
            <span className="statistics-activity-value">{formatValue(value)}</span>
            {value != null && <span className="statistics-activity-note"> 人</span>}
            {value == null ? <div className="statistics-activity-warning">本期汇总不可用</div> :
              value === 0 ? <div className="statistics-activity-note">本期无记录</div> : null}
          </article>
        })}
      </section>
      <ChartCard compact model={model} onSelect={drill}
        extra={<div className="statistics-activity-tools">
          <Radio.Group aria-label="趋势模式" optionType="button" size="small" value={mode}
            options={[{ value: 'people', label: '人数' }, { value: 'rate', label: '参与率' }]}
            onChange={(event) => setMode(event.target.value)} />
          <Select aria-label="图表对比期" size="small" value={comparison} onChange={onComparison}
            options={[{ value: 'none', label: '不对比' }, { value: 'previous', label: '环比' }, { value: 'year', label: '同比' }]} />
          <Select aria-label="趋势图形" size="small" value={bars ? 'bars' : 'line'} onChange={(value) => setBars(value === 'bars')}
            options={[{ value: 'line', label: '折线' }, { value: 'bars', label: '柱状' }]} />
        </div>}
        controls={<>
          {!rate && <Checkbox.Group className="statistics-activity-tools" aria-label="人数系列" value={visible} onChange={setVisible}>
            {peopleKeys.map((key, index) => <Checkbox key={key} value={key}>
              <span className="statistics-activity-legend" aria-hidden="true" style={{ backgroundColor: chartColors[index] }} />{names[key]}
            </Checkbox>)}
          </Checkbox.Group>}
          {(comparisonIssue || hasComparison || outOfRange) && <div className="statistics-activity-tools" role="status">
            {hasComparison && <span className="statistics-activity-note">{bars ? '浅色柱' : '虚线'}为{comparison === 'year' ? '同比' : '环比'}同期</span>}
            {comparisonIssue && <span className="statistics-activity-warning">{comparisonIssue}</span>}
            {outOfRange && <span className="statistics-activity-warning">参与率超过 100%，保留原值；两类用户不必互相包含。</span>}
          </div>}
        </>}
        footer={rate ? '两类人数之比，不是转化率。' : '两项人数分别去重，不可相加。'}
      />
      <Collapse destroyOnHidden items={[{
        key: 'period', label: '周期明细与导出', children: <>
          {canExport && <Button className="statistics-activity-export" size="small" loading={exporting} onClick={onExport}>导出当前周期 CSV</Button>}
          <PeriodTable report={report} metricKeys={metricGroups.activity} columnNames={names} onSelect={drill} compact showUnits />
        </>,
      }, {
        key: 'rules', label: '数据口径', children: <>
          <p>访问活跃按小程序成功登录及主动前台行为统计，排除后台操作、失败请求、心跳及自动轮询；内容参与按产生内容互动的已注册账号统计。</p>
          <p>两项人数各自按账号去重，不能相加，也不能将各校或各时段人数相加作为汇总。参与率为两项人数之比，不是访问用户转化率，不平均各时段比例。</p>
          <p>0 表示已知无记录；— 表示不可用；未来时段留空。整体采集不完整时，各时段仍按实际可用数据展示。</p>
        </>,
      }]} />
    </>
  )
}
