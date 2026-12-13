import { useState } from 'react'
import { Button, Checkbox, Collapse, Radio, Select, Tag } from 'antd'
import type { Metrics, StatisticsReport } from './api'
import { ChartCard } from './charts/chart-card'
import { trendModel } from './charts/chart-model'
import { changeLabel, formatValue, metricNames, metricUnit, shanghai } from './metrics'
import { PeriodTable } from './period-panel'
import { labels, metricGroups } from './views'

const primary = ['posts', 'comments', 'participants'] as const
const sources = ['miniapp_posts', 'web_posts', 'seed_posts', 'unknown_posts'] as const
const periodColumns = [...primary, ...metricGroups.content.filter((key) => !primary.some((metric) => metric === key))]
const modes = {
  volume: { label: '内容量', keys: ['posts', 'comments'] },
  people: { label: '参与人数', keys: ['participants', 'post_authors', 'comment_authors'] },
} satisfies Record<string, { label: string; keys: (keyof Metrics)[] }>
type Mode = keyof typeof modes
type Detail = 'period' | 'source' | 'state'
const granularities: Record<string, string | undefined> = { hour: '按小时', day: '按日', week: '按周', month: '按月' }

function ContentDistribution({ report, detail }: { report: StatisticsReport; detail: 'source' | 'state' }) {
  if (detail === 'source') return (
    <>
      <p>按本期帖子创建来源统计。未知来源不等于数据缺失。</p>
      <table className="statistics-content-distribution" aria-label="投稿来源">
        <thead><tr><th scope="col">投稿来源</th><th scope="col">新增帖子（帖）</th></tr></thead>
        <tbody>{sources.map((key) => <tr key={key}><th scope="row">{metricNames[key]}</th><td>{formatValue(report.summary[key])}</td></tr>)}</tbody>
      </table>
    </>
  )
  const posts = report.current_state.posts
  const comments = report.current_state.comments
  return (
    <>
      <p>仅统计本期创建内容截至快照时间的状态，不是本期审核或展示次数。不同维度不可相加。</p>
      <table className="statistics-content-distribution" aria-label="当前状态">
        <thead><tr><th scope="col">维度 / 状态</th><th scope="col">帖子（帖）</th><th scope="col">评论（条）</th></tr></thead>
        {(['audit', 'visibility'] as const).map((dimension) => {
          const postStates = posts?.[dimension]
          const commentStates = comments?.[dimension]
          const states = [...new Set([...Object.keys(postStates ?? {}), ...Object.keys(commentStates ?? {})])]
          const name = dimension === 'audit' ? '审核' : '展示'
          return <tbody key={dimension}>
            {states.length ? states.map((state) => <tr key={state}>
              <th scope="row">{name} · {labels[state] ?? state}</th>
              <td>{formatValue(postStates?.[state])}</td><td>{formatValue(commentStates?.[state])}</td>
            </tr>) : <tr><th scope="row">{name}</th><td>—</td><td>—</td></tr>}
          </tbody>
        })}
        <tbody><tr><th scope="row">当前公开（单列）</th><td>{formatValue(posts?.public)}</td><td>{formatValue(comments?.public)}</td></tr></tbody>
      </table>
    </>
  )
}

export function ContentPanel({ report, comparison, onComparison, onSelect, exporting, canExport, onExport }: {
  report?: StatisticsReport
  comparison: string
  onComparison: (value: string) => void
  onSelect?: (date: string) => void
  exporting: boolean
  canExport: boolean
  onExport: () => void
}) {
  const [mode, setMode] = useState<Mode>('volume')
  const [bars, setBars] = useState(false)
  const [hidden, setHidden] = useState<(keyof Metrics)[]>([])
  const [open, setOpen] = useState(false)
  const [detail, setDetail] = useState<Detail>('period')
  const [rulesOpen, setRulesOpen] = useState(false)
  if (!report) return null

  const scope = report.full_site ? '全站' : report.school_id ? report.school_names[0] ?? '所选学校' : '全站（已筛选）'
  const selectedComparison = report.comparisons.find((item) => item.kind === comparison)
  const choice = modes[mode]
  const model = trendModel(report, `${choice.label}趋势`, choice.keys, comparison, bars)
  const currentSeries = model.series.filter((series) => !series.dashed)
  const hasValues = model.series.some((series) => series.dashed && series.data.some((value) => value != null))
  model.series = model.series.filter((series) =>
    !hidden.some((key) => series.id === key || series.id === `${key}-${comparison}`) &&
    (!series.dashed || series.data.some((value) => value != null)),
  )
  if (!model.series.length) model.emptyMessage = '请选择至少一个指标。'
  const showComparison = model.series.some((series) => series.dashed)
  const issue = comparison === 'none' || hasValues ? undefined :
    selectedComparison?.reason ?? (report.period === 'year' && comparison === 'previous' ? '自然年不提供环比。' :
      report.period === 'custom' && comparison === 'year' ? '自定义周期不提供同比。' : '所选指标暂无可用同期数据。')
  const drill = report.granularity === 'hour' ? undefined : onSelect
  model.description = `${granularities[report.granularity] ?? '按时段'} · ${mode === 'volume' ? '帖 / 条' : '人'}${model.zoom ? ' · 默认显示最近 60 个时段' : ''}`
  return (
    <>
      <div className="statistics-compact-meta" role="status">
        <span>{scope}</span>
        <span>{shanghai(report.window.start_at)} 至 {shanghai(report.window.actual_end_at)} · 北京时间</span>
        {report.window.state === 'in_progress' && <Tag color="blue">进行中</Tag>}
        <span>截至 {shanghai(report.as_of)}</span>
        {!report.coverage.content && <Tag color="warning">内容数据有缺口</Tag>}
      </div>
      <section className="statistics-content-metrics" aria-label="本期核心指标">
        {primary.map((key) => {
          const value = report.summary[key]
          const status = value == null ? '暂无可用数据' : !report.coverage.content ? '仅含已有记录' : value === 0 ? '本期无记录' : undefined
          return <article key={key} className="statistics-content-metric">
            <div className="statistics-content-metric-label">{metricNames[key]}</div>
            <span className="statistics-content-metric-value">{formatValue(value)}</span>
            {value != null && <span className="statistics-content-unit"> {metricUnit(key)}</span>}
            {status && <div className={value == null || !report.coverage.content ? 'statistics-content-warning' : 'statistics-content-note'}>{status}</div>}
            {comparison !== 'none' && <div className="statistics-content-note">
              {comparison === 'year' ? '同比' : '环比'} {changeLabel(selectedComparison?.changes[key])}
            </div>}
          </article>
        })}
      </section>
      <ChartCard compact model={model} onSelect={drill}
        extra={<div className="statistics-content-tools">
          <Radio.Group aria-label="趋势指标" optionType="button" size="small" value={mode} onChange={(event) => setMode(event.target.value)}
            options={Object.entries(modes).map(([value, item]) => ({ value, label: item.label }))} />
          <Select aria-label="图表对比期" size="small" value={comparison} onChange={onComparison}
            options={[{ value: 'none', label: '不对比' }, { value: 'previous', label: '环比' }, { value: 'year', label: '同比' }]} />
          <Select aria-label="趋势图形" size="small" value={bars ? 'bars' : 'line'} onChange={(value) => setBars(value === 'bars')}
            options={[{ value: 'line', label: '折线' }, { value: 'bars', label: '柱状' }]} />
        </div>}
        controls={<div className="statistics-content-tools">
          {currentSeries.map((series, index) => {
            const key = choice.keys[index]
            const checked = !hidden.includes(key)
            return <Checkbox key={key} checked={checked} onChange={() => setHidden((previous) =>
              checked ? [...previous, key] : previous.filter((item) => item !== key),
            )}>
              <span className="statistics-content-legend" aria-hidden="true" style={{ backgroundColor: series.color }} />
              {metricNames[key]}
            </Checkbox>
          })}
          {showComparison && <span className="statistics-content-note">{bars ? '浅色柱为同期' : '虚线为同期'}</span>}
          {issue && <span className="statistics-content-warning" role="status">{issue}</span>}
        </div>}
        footer={mode === 'people' ? '时段人数按账号去重，不可直接相加。' : drill ? '点击时段可下钻。' : undefined}
      />
      <Collapse activeKey={open ? ['details'] : []} onChange={(keys) => setOpen(keys.includes('details'))} destroyOnHidden items={[{
        key: 'details', label: '明细与分布', children: open && <>
          <div className="statistics-content-tools statistics-content-detail-tools">
            <Radio.Group aria-label="明细与分布类型" optionType="button" size="small" value={detail} onChange={(event) => setDetail(event.target.value)}
              options={[{ value: 'period', label: '周期明细' }, { value: 'source', label: '投稿来源' }, { value: 'state', label: '当前状态' }]} />
            {detail === 'period' && <Button size="small" disabled={!canExport} loading={exporting} onClick={onExport}>导出当前周期 CSV</Button>}
          </div>
          {detail === 'period' ? <PeriodTable report={report} metricKeys={periodColumns} onSelect={drill} compact />
            : <ContentDistribution report={report} detail={detail} />}
        </>,
      }]} />
      <Collapse className="statistics-content-rules" activeKey={rulesOpen ? ['rules'] : []} onChange={(keys) => setRulesOpen(keys.includes('rules'))} items={[{
        key: 'rules', label: '数据口径', children: <>
          <p>帖子和评论按创建时间统计，包括后来删除、隐藏或拒绝的记录；编辑不计新增，新增帖子包含仿真发帖。</p>
          <p>内容参与人数按账号去重，排除模拟账号；发帖人数和评论人数不能相加得到参与人数。</p>
          <p>0 表示已知无记录；— 表示不可用；未来时段留空。{!report.coverage.content && '存在数据缺口时，仅展示已有记录，不计算增长率。'}</p>
        </>,
      }]} />
    </>
  )
}
