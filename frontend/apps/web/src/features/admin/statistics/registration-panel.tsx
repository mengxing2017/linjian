import { useState } from 'react'
import { Button, Collapse, Radio, Select, Tag } from 'antd'
import type { StatisticsReport } from './api'
import { ChartCard } from './charts/chart-card'
import { trendModel } from './charts/chart-model'
import { formatValue, metricNames, metricUnit, shanghai } from './metrics'
import { PeriodTable } from './period-panel'
import { metricGroups } from './views'
import './registration.css'

const modes = {
  registrations: '新增注册',
  cumulative_registrations: '累计注册',
  new_participants: '新注册参与人数',
  new_participation_rate: '新注册参与率',
} as const
type Mode = keyof typeof modes
const modeOptions = (Object.keys(modes) as Mode[]).map((value) => ({ value, label: modes[value] }))
const granularities: Record<string, string | undefined> = { hour: '按小时', day: '按日', week: '按周', month: '按月' }
const groups = [
  ['known_school', '已知学校'],
  ['unassigned', '未归属学校'],
  ['unknown', '学校归属数据缺失'],
] as const

function RegistrationDistribution({ report }: { report: StatisticsReport }) {
  return (
    <>
      <p>按首次注册时的学校归属统计，之后绑定学校不改写历史。</p>
      <table className="statistics-registration-distribution" aria-label="注册归属分布">
        <thead><tr><th scope="col">注册归属</th><th scope="col">新增注册人数（人）</th></tr></thead>
        <tbody>
          {groups.map(([key, label]) => <tr key={key}><th scope="row">{label}</th><td>{formatValue(report.registration_groups[key])}</td></tr>)}
        </tbody>
      </table>
    </>
  )
}

export function RegistrationPanel({ report, comparison, onComparison, onSelect, canExport, exporting, onExport }: {
  report?: StatisticsReport
  comparison: string
  onComparison: (value: string) => void
  onSelect?: (date: string) => void
  canExport: boolean
  exporting: boolean
  onExport: () => void
}) {
  const [mode, setMode] = useState<Mode>('registrations')
  const [bars, setBars] = useState(false)
  const [detail, setDetail] = useState<'period' | 'assignment'>('period')
  const [open, setOpen] = useState(false)
  if (!report) return null

  const { coverage, summary } = report
  const cumulative = mode === 'cumulative_registrations'
  const rate = mode === 'new_participation_rate'
  const cohort = rate || mode === 'new_participants'
  const effectiveComparison = cumulative ? 'none' : comparison
  const selectedComparison = report.comparisons.find((item) => item.kind === effectiveComparison)
  const hasComparableBuckets = Boolean(selectedComparison?.window && selectedComparison.buckets.some(
    (bucket) => bucket.state !== 'future' && bucket.metrics[mode] != null,
  ))
  const model = trendModel(report, `${modes[mode]}趋势`, [mode], hasComparableBuckets ? effectiveComparison : 'none', bars && !cumulative)
  model.description = `${granularities[report.granularity] ?? '按时段'} · ${metricUnit(mode)}${model.zoom ? ' · 默认显示最近 60 个时段' : ''}`
  const issue = effectiveComparison === 'none' || hasComparableBuckets ? undefined :
    selectedComparison?.reason ?? (report.period === 'year' && comparison === 'previous' ? '自然年不提供环比。' :
      report.period === 'custom' && comparison === 'year' ? '自定义周期不提供同比。' : '所选指标暂无可用同期数据。')
  const cohortIssue = !coverage.registration ? '注册记录有缺口。' : !coverage.registration_assignment ? '学校归属数据缺失。' :
    !coverage.content ? '内容数据有缺口。' : undefined
  if (cohort && cohortIssue) model.emptyMessage = `所选指标暂无可用数据：${cohortIssue}`
  else if (rate && summary.registrations === 0) model.emptyMessage = '本期无新增，参与率不可用。'
  else if (cumulative && !coverage.registration_base) model.emptyMessage = '累计基数缺失或异常，暂无可用趋势。'
  else if (mode === 'registrations' && !coverage.registration_assignment) model.emptyMessage = '学校归属数据缺失，暂无可用趋势。'
  const outOfRange = rate && model.series.some((series) => series.data.some((value) => value != null && (value < 0 || value > 100)))
  const drill = report.granularity === 'hour' ? undefined : onSelect
  const assignment = report.full_site && detail === 'assignment'
  const scope = report.full_site ? '全站' : report.school_id ? report.school_names[0] ?? '所选学校' : '全站（已筛选）'

  return (
    <>
      <div className="statistics-compact-meta" role="status">
        <span>{scope}</span>
        <span>{shanghai(report.window.start_at)} 至 {shanghai(report.window.actual_end_at)} · 北京时间</span>
        {report.window.state === 'in_progress' && <Tag color="blue">进行中</Tag>}
        <span>截至 {shanghai(report.as_of)}</span>
        {!coverage.registration && <Tag color="warning">注册记录有缺口或时间异常</Tag>}
        {!coverage.registration_assignment && <Tag color="warning">学校归属数据缺失</Tag>}
      </div>
      <section className="statistics-registration-metrics" aria-label="本期核心指标">
        {(['registrations', 'cumulative_registrations'] as const).map((key) => {
          const value = summary[key]
          const total = key === 'cumulative_registrations'
          const note = value == null ? (total && !coverage.registration_base ? '累计基数缺失或异常' :
            !coverage.registration_assignment ? '学校归属缺失' : '暂无可用数据') :
            !coverage.registration ? '仅含已有记录' : total ? '含期初基数 · 截至所选窗口末' : value === 0 ? '本期无新增' : undefined
          return <article className="statistics-registration-metric" key={key}>
            <div className="statistics-registration-label">{metricNames[key]}</div>
            <span className="statistics-registration-value">{formatValue(value)}</span>
            {value != null && <span className="statistics-registration-note"> 人</span>}
            {note && <div className={value == null || !coverage.registration ? 'statistics-registration-warning' : 'statistics-registration-note'}>{note}</div>}
          </article>
        })}
      </section>
      <ChartCard compact model={model} onSelect={drill}
        extra={<div className="statistics-registration-tools">
          <Select<Mode> aria-label="趋势指标" size="small" value={mode} onChange={setMode} options={modeOptions} />
          <Select aria-label="图表对比期" size="small" disabled={cumulative} value={comparison} onChange={onComparison}
            options={[{ value: 'none', label: '不对比' }, { value: 'previous', label: '环比' }, { value: 'year', label: '同比' }]} />
          {!cumulative && <Select aria-label="趋势图形" size="small" value={bars ? 'bars' : 'line'} onChange={(value) => setBars(value === 'bars')}
            options={[{ value: 'line', label: '折线' }, { value: 'bars', label: '柱状' }]} />}
        </div>}
        controls={(issue || hasComparableBuckets || outOfRange) && <div className="statistics-registration-tools" role="status">
          {hasComparableBuckets && <span className="statistics-registration-note">{bars ? '浅色柱' : '虚线'}为{comparison === 'year' ? '同比' : '环比'}同期</span>}
          {issue && <span className="statistics-registration-warning">{issue}</span>}
          {outOfRange && <span className="statistics-registration-warning">参与率超出 0–100%，图表保留原值，请核查统计口径。</span>}
        </div>}
        footer={cumulative ? '含期初基数；不展示同期曲线。' : rate ? '新增为 0 或数据不全时，参与率不可用。' : drill ? '点击时段可下钻。' : undefined}
      />
      <Collapse activeKey={open ? ['details'] : []} onChange={(keys) => setOpen(keys.includes('details'))} destroyOnHidden items={[{
        key: 'details', label: '明细与分布', children: open && <>
          <div className="statistics-registration-tools statistics-registration-detail-tools">
            {report.full_site ? <Radio.Group aria-label="明细与分布类型" optionType="button" size="small" value={detail}
              onChange={(event) => setDetail(event.target.value)}
              options={[{ value: 'period', label: '周期明细' }, { value: 'assignment', label: '注册归属分布' }]} /> : <span>周期明细</span>}
            {!assignment && <Button size="small" disabled={!canExport} loading={exporting} onClick={onExport}>导出当前周期 CSV</Button>}
          </div>
          {assignment ? <RegistrationDistribution report={report} /> :
            <PeriodTable report={report} metricKeys={metricGroups.registration} onSelect={drill} compact showUnits />}
        </>,
      }]} />
      <Collapse className="statistics-registration-rules" items={[{
        key: 'rules', label: '数据口径', children: <>
          <p>按首次小程序注册计数，不含后台账号；之后绑定学校不改写注册时的归属。</p>
          <p>累计注册含期初基数。新注册参与率为该时段参与内容互动的新注册人数除以新增注册人数，不按时段参与率取平均。</p>
          <p>未归属学校不等于归属数据缺失。0 表示已知无记录；— 表示不可用；未来时段留空。</p>
        </>,
      }]} />
    </>
  )
}
