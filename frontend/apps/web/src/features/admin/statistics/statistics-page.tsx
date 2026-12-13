import { statisticsPermissions } from './api'
import { useEffect, useRef, useState } from 'react'
import { hashKey, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import dayjs from 'dayjs'
import {
  Alert,
  Collapse,
  Button,
  Card,
  Col,
  Radio,
  Row,
  Select,
  Skeleton,
  Space,
  Statistic,
  Tag,
} from 'antd'
import {
  ApiError,
  statisticsApi,
  type StatisticsQuery,
  type Period,
  type StatisticsReport,
  type StatisticsView,
} from './api'
import { changeLabel, metricNames, shanghai } from './metrics'
import { titles, metricGroups, coverageReasons } from './views'
import { ActivityPanel } from './activity-panel'
import { ContentPanel } from './content-panel'
import { RegistrationPanel } from './registration-panel'
import { OverviewPanel, overviewViews, type OverviewMetric, type OverviewView } from './overview-panel'
import { SchoolComparison } from './school-comparison'
import { DatePicker } from '../../../shared/date-picker'
import { ReloadOutlined } from '@ant-design/icons'
import './overview.css'
import './content.css'

interface Props {
  view?: StatisticsView
  user: { id: string; platform_admin: boolean; grants: { school_id: string; role: string }[] }
  schools: { id: string; name: string; status: string }[]
  onOpenView?: (view: OverviewView) => void
}
const periods = [
  { label: '日', value: 'day' },
  { label: '周', value: 'week' },
  { label: '月', value: 'month' },
  { label: '年', value: 'year' },
  { label: '自定义', value: 'custom' },
] as const

function isCalendarDate(value = '') {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function reportOptions(userId: string, scope: string, query: StatisticsQuery) {
  return {
    queryKey: ['linjian', 'statistics', userId, scope, query] as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => statisticsApi.report(scope || undefined, query, signal),
    staleTime: 60000,
    retry: false,
    placeholderData: undefined,
  }
}
function date(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value)
  return ['year', 'month', 'day'].map((key) => parts.find((p) => p.type === key)?.value).join('-')
}
export function StatisticsPage({ user, schools, view = 'overview', onOpenView }: Props) {
  const [params, setParams] = useSearchParams()
  const [comparison, setComparison] = useState('none')
  const [selectedMetric, setSelectedMetric] = useState<OverviewMetric>('posts')
  const overview = view === 'overview'
  const content = view === 'content'
  const registration = view === 'registration'
  const activity = view === 'activity'
  const compact = overview || content || registration || activity
  const metricKeys = metricGroups[view]

  const authorized = schools.filter(
    (s) =>
      user.platform_admin ||
      (s.status === 'normal' &&
        user.grants.some((g) => g.school_id === s.id && ['admin', 'operator'].includes(g.role))),
  )
  const scope =
    view === 'schools'
      ? ''
      : (params.get('statistics_school') ?? (user.platform_admin ? '' : (authorized[0]?.id ?? '')))
  // The school list supplies selector options, not platform administrators' permissions.
  // It may still be loading or may omit a school opened through a direct link.
  const checkPermission = !user.platform_admin && !!scope && authorized.some((school) => school.id === scope)
  const permission = useQuery({queryKey:['linjian','school-permissions',user.id,scope],queryFn:({signal})=>statisticsPermissions.mine(scope,signal),enabled:checkPermission,retry:false,staleTime:0})
  const permissions = permission.isError ? [] : permission.data?.effective_permissions ?? []
  const allowed = user.platform_admin || (checkPermission && permissions.includes('statistics.school.read'))
  const canExport = user.platform_admin || permissions.includes('statistics.school.export')
  const selectedPeriod = params.get('statistics_period') ?? 'month'
  const period: Period = ['day', 'week', 'month', 'year', 'custom'].includes(selectedPeriod)
    ? (selectedPeriod as Period)
    : 'month'
  const query: StatisticsQuery =
    period === 'custom'
      ? {
          period,
          start_date: params.get('statistics_start') ?? date(new Date(Date.now() - 29 * 86400000)),
          end_date: params.get('statistics_end') ?? date(),
          granularity: (params.get('statistics_granularity') ??
            'day') as StatisticsQuery['granularity'],
        }
      : { period, anchor_date: params.get('statistics_date') ?? date() }
  query.view = view
  query.comparison = overview ? 'none' : comparison as StatisticsQuery['comparison']
  const invalidDates =
    period === 'custom'
      ? !isCalendarDate(query.start_date) ||
        !isCalendarDate(query.end_date) ||
        query.start_date! > query.end_date! ||
        query.end_date! > date() ||
        (Date.parse(query.end_date!) - Date.parse(query.start_date!)) / 86400000 >= 366 ||
        ((content || registration || activity) && !['day', 'week', 'month'].includes(query.granularity ?? ''))
      : !isCalendarDate(query.anchor_date) || query.anchor_date! > date()

  if (!scope && user.platform_admin && params.get('statistics_status'))
    query.school_status = params.get('statistics_status') as StatisticsQuery['school_status']
  const options = reportOptions(user.id, scope, query)
  const q = useQuery({ ...options, enabled: allowed && !invalidDates })
  const accessError = q.error instanceof ApiError && [401, 403].includes(q.error.status)
  const [deniedSnapshots] = useState(() => new WeakSet<StatisticsReport>())
  useEffect(() => {
    if (activity && accessError && q.data) deniedSnapshots.add(q.data)
  }, [activity, accessError, q.data, deniedSnapshots])
  const r = invalidDates || !allowed || (q.error && !activity) || accessError ||
    (activity && q.data && deniedSnapshots.has(q.data)) ? undefined : q.data
  const trend = useQuery({
    ...reportOptions(user.id, scope, { ...query, view: overviewViews[selectedMetric], comparison: 'none' }),
    enabled: overview && !!r,
  })
  const summaryKey = hashKey(options.queryKey)
  const refreshTrend = useRef<{ summaryKey: string; run: typeof trend.refetch } | null>(null)
  const refetchTrend = trend.refetch
  useEffect(() => {
    refreshTrend.current = overview && allowed && !invalidDates ? { summaryKey, run: refetchTrend } : null
    return () => { refreshTrend.current = null }
  }, [overview, allowed, invalidDates, summaryKey, refetchTrend])
  const refresh = async () => {
    const result = await q.refetch()
    if (result.isSuccess && refreshTrend.current?.summaryKey === summaryKey) {
      await refreshTrend.current.run()
    }
  }
  const [exportError, setExportError] = useState('')
  const [exporting, setExporting] = useState(false)
  const update = (values: Record<string, string>) => {
    setExportError('')
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries(values)) next.set(`statistics_${key}`, value)
      return next
    })
  }
  const snapshotRef = useRef<string | undefined>(undefined)
  snapshotRef.current = r?.id
  const download = async (kind: 'periods' | 'schools') => {
    if (!r || !canExport) return
    setExportError('')
    setExporting(true)
    try {
      const bytes = await statisticsApi.export(scope || undefined, r.id, kind)
      if (snapshotRef.current !== r.id) return
      const url = URL.createObjectURL(new Blob([bytes], { type: 'text/csv;charset=utf-8' }))
      const a = document.createElement('a')
      a.href = url
      a.download = `linjian-statistics-${kind}-${query.anchor_date ?? query.start_date}.csv`
      a.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      if (snapshotRef.current === r.id) setExportError(error instanceof Error ? error.message : '导出失败')
    } finally {
      setExporting(false)
    }
  }
  const drill = (value: string) => {
    if (period === 'day') return
    update({ period: period === 'year' || (activity && r?.granularity === 'month') ? 'month' : 'day', date: date(new Date(value)) })
  }
  const shiftedDate = (amount: number) => {
    const d = new Date(`${query.anchor_date ?? date()}T00:00:00Z`)
    if (Number.isNaN(d.getTime())) return date()
    if (period === 'month') {
      d.setUTCDate(1)
      d.setUTCMonth(d.getUTCMonth() + amount)
    } else if (period === 'year') {
      d.setUTCMonth(0, 1)
      d.setUTCFullYear(d.getUTCFullYear() + amount)
    } else d.setUTCDate(d.getUTCDate() + amount * (period === 'week' ? 7 : 1))
    return d.toISOString().slice(0, 10)
  }
  const shift = (amount: number) => update({ date: shiftedDate(amount) })
  const openSpecialty = (target: OverviewView) => {
    if (onOpenView) return onOpenView(target)
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      next.set('view', `statistics-${target}`)
      return next
    })
  }
  const scopeFilters = (
    <>
        {view === 'schools' ? (
          <Tag>全部学校</Tag>
        ) : user.platform_admin || authorized.length > 1 ? (
          <Select
            aria-label="学校范围"
            style={compact ? undefined : { minWidth: 200 }}
            className={compact ? 'statistics-compact-scope' : undefined}
            popupMatchSelectWidth={false}
            showSearch
            optionFilterProp="label"
            value={scope}
            options={[
              ...(user.platform_admin ? [{ value: '', label: '全站' }] : []),
              ...authorized.map((s) => ({
                value: s.id,
                label: `${s.name}${s.status === 'hidden' ? '（隐藏）' : ''}`,
              })),
            ]}
            onChange={(value) => update({ school: value })}
          />
        ) : (
          <Tag>统计学校：{authorized[0]?.name}</Tag>
        )}
        {!scope && user.platform_admin && (
          <Select
            aria-label="状态筛选"
            style={compact ? undefined : { width: 160 }}
            value={query.school_status ?? ''}
            options={[
              { value: '', label: '全部学校状态' },
              { value: 'normal', label: '正常学校' },
              { value: 'hidden', label: '隐藏学校' },
            ]}
            onChange={(value) => update({ status: value })}
          />
        )}

        {!compact && <Button onClick={() => void q.refetch()} loading={q.isFetching}>
          刷新
        </Button>}
    </>
  )
  const standardDates = (
    <>
      <Button onClick={() => shift(-1)}>上一周期</Button>
      <DatePicker
        aria-label="周期日期"
        value={query.anchor_date ? dayjs(query.anchor_date) : null}
        maxDate={dayjs(date())}
        allowClear={false}
        format="YYYY-MM-DD"
        onChange={(value) => update({ date: value?.format('YYYY-MM-DD') ?? '' })}
      />
      <Button disabled={shiftedDate(1) > date()} onClick={() => shift(1)}>下一周期</Button>
    </>
  )
  const periodFilters = (
    <>
          {compact ? (
            <Select
              aria-label="报表周期"
              className="statistics-compact-period"
              value={period}
              options={[...periods]}
              onChange={(value) => update({ period: value, date: date() })}
            />
          ) : (
          <Radio.Group
            aria-label="报表周期"
            value={period}
            options={[...periods]}
            onChange={(e) => update({ period: e.target.value, date: date() })}
          />
          )}
          {period === 'custom' ? (
            <>
              <label>
                开始日期{' '}
                <DatePicker
                  aria-label="开始日期"
                  value={query.start_date ? dayjs(query.start_date) : null}
                  maxDate={dayjs(date())}
                  allowClear={false}
                  format="YYYY-MM-DD"
                  onChange={(value) => update({ start: value?.format('YYYY-MM-DD') ?? '' })}
                />
              </label>
              <label>
                结束日期{' '}
                <DatePicker
                  aria-label="结束日期"
                  value={query.end_date ? dayjs(query.end_date) : null}
                  maxDate={dayjs(date())}
                  allowClear={false}
                  format="YYYY-MM-DD"
                  onChange={(value) => update({ end: value?.format('YYYY-MM-DD') ?? '' })}
                />
              </label>
              <Select
                aria-label="统计粒度"
                style={{ width: 120 }}
                value={query.granularity}
                options={['day', 'week', 'month'].map((value, i) => ({
                  value,
                  label: ['按日', '按周', '按月'][i],
                }))}
                onChange={(value) => update({ granularity: value })}
              />
            </>
          ) : compact ? <div className="statistics-compact-dates">{standardDates}</div> : standardDates}
    </>
  )
  if (!allowed) {
    if (checkPermission && permission.isPending) return <Alert type="info" title="正在检查学校统计权限…" />
    const alternatives = authorized.filter((school) => school.id !== scope)
    return (
      <Alert
        type="warning"
        title="无权查看该学校统计，请选择有管理授权的学校。"
        description={compact && alternatives.length > 1 ? scopeFilters : undefined}
        action={alternatives.length === 1 || (!compact && alternatives.length > 0) ? (
          <Button onClick={() => update({ school: alternatives[0].id })}>返回已授权学校</Button>
        ) : undefined}
      />
    )
  }
  return (
    <div className={compact ? `business-panel statistics-compact statistics-${view}` : 'business-panel'} aria-label={titles[view]}>
      {compact ? (
        <div role="group" aria-label="统计筛选" className="statistics-compact-filters">
          <div className="statistics-compact-filter-controls">{scopeFilters}{periodFilters}</div>
          <Button
            aria-label="刷新"
            title="刷新"
            icon={<ReloadOutlined />}
            disabled={invalidDates}
            loading={q.isFetching}
            onClick={() => void refresh()}
          />
        </div>
      ) : (
        <>
          <Space wrap style={{ marginBottom: 16 }}>{scopeFilters}</Space>
          <div><Space wrap>{periodFilters}</Space></div>
        </>
      )}
      {invalidDates && (
        <Alert type="warning" title="请选择有效日期，自定义范围最多 366 天且不能包含未来日期。" />
      )}
      {q.error && (
        <Alert
          type="error"
          showIcon
          title={q.error.message}
          action={<Button onClick={() => void (overview ? refresh() : q.refetch())}>重试</Button>}
        />
      )}
      {q.isPending && allowed && !invalidDates && !q.error && (
        <div className={overview ? 'statistics-overview-summary-loading' : undefined} role="status" aria-label="正在加载统计摘要"><Skeleton active /></div>
      )}
      {exportError && (
        <Alert type="error" title={exportError} closable onClose={() => setExportError('')} />
      )}
      {overview && r && (
        <OverviewPanel
          report={r}
          metric={selectedMetric}
          onMetric={setSelectedMetric}
          trend={trend.isError ? undefined : trend.data}
          trendError={trend.error}
          retryTrend={() => void trend.refetch()}
          onOpenView={openSpecialty}
        />
      )}
      {content && (
        <ContentPanel
          key={`${user.id}-${scope}`}
          report={r}
          comparison={comparison}
          onComparison={setComparison}
          onSelect={period === 'day' ? undefined : drill}
          exporting={exporting}
          canExport={canExport}
          onExport={() => void download('periods')}
        />
      )}
      {registration && (
        <RegistrationPanel
          key={`${user.id}-${scope}`}
          report={r}
          comparison={comparison}
          onComparison={setComparison}
          onSelect={period === 'day' ? undefined : drill}
          exporting={exporting}
          canExport={canExport}
          onExport={() => void download('periods')}
        />
      )}
      {activity && (
        <ActivityPanel
          key={`${user.id}-${scope}`}
          report={r}
          comparison={comparison}
          onComparison={setComparison}
          onSelect={drill}
          exporting={exporting}
          canExport={canExport}
          onExport={() => void download('periods')}
        />
      )}
      {!compact && r && (
        <>
          <p>
            {r.full_site ? '全站' : r.school_names.join('、') || '全站（已筛选）'} ·{' '}
            {shanghai(r.window.start_at)} 至 {shanghai(r.window.actual_end_at)} · 北京时间
            {r.window.state === 'in_progress' && <Tag>进行中</Tag>}
          </p>
          <Alert type="info" title="帖子总量含仿真发帖，按实际创建时间统计；参与人数排除模拟账号。" description={r.summary.posts == null ? undefined : `投稿来源：小程序 ${r.summary.miniapp_posts ?? "—"}，后台直接发布 ${r.summary.web_posts ?? "—"}，模拟 ${r.summary.seed_posts ?? "—"}，未知 ${r.summary.unknown_posts ?? "—"}`} />
          <Row gutter={[12, 12]} align="stretch">
            {metricKeys.map((key) => (
              <Col
                xs={24}
                sm={12}
                xl={8}
                key={key}
                style={{ display: 'flex' }}
              >
                <Card size="small" style={{ width: '100%', height: '100%' }}>
                  <Statistic title={metricNames[key]} value={r.summary[key] ?? '—'} />
                  {r.summary[key] == null ? (
                    <span>暂未具备完整数据</span>
                  ) : (
                    (([
                      'posts',
                      'comments',
                      'post_authors',
                      'comment_authors',
                      'participants',
                    ].includes(key) &&
                      !r.coverage.content) ||
                      (key === 'registrations' && !r.coverage.registration)) && (
                      <span>数据存在缺口，仅展示现有记录</span>
                    )
                  )}
                  {r.comparisons.map(
                    (c) =>
                      c.changes[key] && (
                        <div key={c.kind}>
                          {c.kind === 'year' ? '同比' : '环比'} {changeLabel(c.changes[key])}
                        </div>
                      ),
                  )}
                </Card>
              </Col>
            ))}
          </Row>
          {view === 'schools' && (
            <SchoolComparison
              key={`schools-${r.id}`}
              report={r}
              userId={user.id}
              exporting={exporting}
              onExport={() => void download('schools')}
              onSchool={(id, target) =>
                setParams((p) => {
                  const next = new URLSearchParams(p)
                  next.set('view', `statistics-${target}`)
                  next.set('statistics_school', id)
                  return next
                })
              }
            />
          )}
          <Collapse
            style={{ marginTop: 16 }}
            items={[
              {
                key: 'definitions',
                label: coverageReasons(r, view).length ? '数据完整性与统计规则说明' : '统计规则说明',
                children: (
                  <>
                    {coverageReasons(r, view).length > 0 && (
                      <p>{coverageReasons(r, view).join('；')}</p>
                    )}
                    <p>
                      注册按注册时学校归属冻结；活跃按行为学校归属。全站人数按账号去重。新库内容和注册从零开始统计，无记录时显示 0；存在数据缺口时单独说明。—
                      表示指标不可用或不可比，未发生的未来周期留空。
                    </p>
                    <p>数据截至 {shanghai(r.as_of)}</p>
                  </>
                ),
              },
            ]}
          />
        </>
      )}
    </div>
  )
}
