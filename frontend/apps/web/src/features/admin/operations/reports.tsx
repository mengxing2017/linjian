import { useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Empty, Input, Select, Space, Spin, Tag } from 'antd'
import { AdminPageTabs } from '../admin-page-tabs'
import { ApiError, serviceApi, type OperationReport } from './api'
import { useSchoolPermission } from '../workspace/permissions-context'
import { toBeijingInput } from '../../../shared/beijing-time'
import { ReportResults, placementLabels, type Placement } from './report-results'
import './reports.css'

const dayMs = 86_400_000
const snapshotMs = 600_000
const midnight = (day: string) => `${day}T00:00:00+08:00`
const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10)
const scenes = [['all', '全部位置'], ['banner', '首页横幅'], ['service', '服务入口']] as const
type Scene = typeof scenes[number][0]
type ServicePlacement = Exclude<Placement, 'home_banner'>
const servicePositions: ServicePlacement[] = ['home_shortcut', 'more_services', 'service_detail']
type Filters = { start: string; end: string; schoolId: string; resourceId: string }
type Criteria = Filters & { placement?: Placement }
type Snapshot = { data: OperationReport; criteria: Criteria; expiresAt: number }
type Status = 'idle' | 'generate' | 'page' | 'export'
type Failure = { kind: 'error' | 'expired' | 'permission'; message: string }
type ReportProps = { school?: string; schools?: readonly { id: string; name: string }[] }

function initialFilters(): Filters {
  const today = toBeijingInput().slice(0, 10)
  return { start: shiftDay(today, -7), end: shiftDay(today, -1), schoolId: '', resourceId: '' }
}

function validate({ start, end }: Filters) {
  if (!start || !end || start > end) return '请选择有效日期，结束日不能早于开始日。'
  if ((Date.parse(end) - Date.parse(start)) / dayMs >= 365) return '查询范围最多 365 天，请缩小日期范围。'
  return ''
}

function reportFailure(cause: unknown, action: Status): Failure {
  if (cause instanceof ApiError) {
    if (cause.status === 401 || cause.status === 403) return { kind: 'permission', message: '登录状态或运营效果权限已变更，请重新登录或核对权限。' }
    if ((action === 'page' || action === 'export') && (cause.status === 404 || cause.status === 410)) {
      return { kind: 'expired', message: '报告已过期或不可用，请重新生成。' }
    }
    if (cause.status === 429) return { kind: 'error', message: '报告生成过于频繁或快照数量已达上限，请稍后重试。' }
    if (cause.status === 413 || cause.message.includes('缩小范围')) return { kind: 'error', message: `${cause.message}。请缩小日期、学校或展示位置范围。` }
  }
  const label = action === 'page' ? '加载明细失败' : action === 'export' ? '导出失败' : '生成报告失败'
  return { kind: 'error', message: cause instanceof Error && cause.message ? `${label}：${cause.message}` : label }
}

function ReportFilters({ school, schools = [], draft, update, scene, position, setPosition, advanced, setAdvanced, submit, generating }:
  ReportProps & { draft: Filters; update: (draft: Filters) => void; scene: Scene; position: ServicePlacement; setPosition: (value: ServicePlacement) => void; advanced: boolean; setAdvanced: (value: boolean) => void; submit: () => void; generating: boolean }) {
  const invalid = validate(draft)
  return <div>
    <p>{scene === 'banner' ? '横幅点击包含点图放大和「查看详情」，现有数据不区分两者。' : '按访问发生时的学校记账；同一平台横幅可分别计入不同学校。'}</p>
    <form onSubmit={event => { event.preventDefault(); submit() }}>
      <div className="operation-report-filters">
        {!school && <label>统计学校<Select aria-label="统计学校" showSearch optionFilterProp="label" value={draft.schoolId}
          options={[{ value: '', label: '全部学校' }, ...schools.map(({ id, name }) => ({ value: id, label: name }))]}
          onChange={schoolId => update({ ...draft, schoolId })} /></label>}
        {scene === 'service' && <label>展示位置<Select aria-label="展示位置" value={position}
          options={servicePositions.map(value => ({ value, label: placementLabels[value] }))} onChange={setPosition} /></label>}
        <label>开始日<Input type="date" value={draft.start} onChange={event => update({ ...draft, start: event.target.value })} /></label>
        <label>结束日（含）<Input type="date" value={draft.end} onChange={event => update({ ...draft, end: event.target.value })} /></label>
      </div>
      <p>日期按北京时间统计，包含开始日和结束日，可以查询同一天。</p>
      <details className="operation-report-advanced" open={advanced} onToggle={event => setAdvanced(event.currentTarget.open)}><summary>高级筛选</summary>
        <label>资源 ID<Input value={draft.resourceId} onChange={event => update({ ...draft, resourceId: event.target.value })} /></label>
      </details>
      {invalid && <Alert type="warning" title={invalid} />}
      <Button type="primary" htmlType="submit" loading={generating} disabled={Boolean(invalid)}>生成报告</Button>
    </form>
  </div>
}

export function OperationReports(props: ReportProps) {
  const can = useSchoolPermission()
  if (!can('operation.report.read')) return <Alert type="warning" title="当前账号没有运营效果读取权限" />
  const canExport = can('operation.report.export')
  return <ReportPage key={JSON.stringify([props.school, canExport])} {...props} canExport={canExport} />
}

function ReportPage({ school, schools, canExport }: ReportProps & { canExport: boolean }) {
  const [defaults] = useState(initialFilters)
  const [draft, setDraft] = useState(defaults)
  const [advanced, setAdvanced] = useState(false)
  const [submitted, setSubmitted] = useState<Criteria>()
  const [scene, setScene] = useState<Scene>('all')
  const [position, setPosition] = useState<ServicePlacement>('home_shortcut')
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [status, setStatus] = useState<Status>('idle')
  const [failure, setFailure] = useState<Failure>()
  const request = useRef(0)
  const expiryTimer = useRef<number>(undefined)
  useLayoutEffect(() => () => { request.current += 1 }, [])

  const expiresAt = snapshot?.expiresAt
  const snapshotId = snapshot?.data.id
  useLayoutEffect(() => {
    if (expiresAt === undefined) return
    const timer = expiryTimer.current = window.setTimeout(() => {
      request.current += 1
      setSnapshot(undefined)
      setStatus('idle')
      setFailure({ kind: 'expired', message: '报告已过期，请重新生成。' })
    }, Math.max(0, expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expiresAt, snapshotId])

  function fail(cause: unknown, action: Status) {
    const next = reportFailure(cause, action)
    if (next.kind !== 'error') setSnapshot(undefined)
    setFailure(next)
  }

  async function generate(criteria: Criteria) {
    if (validate(criteria)) return
    window.clearTimeout(expiryTimer.current)
    const id = ++request.current
    const expiresAt = Date.now() + snapshotMs
    setSubmitted(criteria)
    setSnapshot(undefined)
    setStatus('generate')
    setFailure(undefined)
    try {
      const data = await serviceApi.report(school, midnight(criteria.start), midnight(shiftDay(criteria.end, 1)), {
        resource_id: criteria.resourceId.trim() || undefined,
        placement: criteria.placement,
        school_ids: !school && criteria.schoolId ? [criteria.schoolId] : [],
      })
      if (request.current === id) setSnapshot({ data, criteria, expiresAt })
    } catch (cause) {
      if (request.current === id) fail(cause, 'generate')
    } finally {
      if (request.current === id) setStatus('idle')
    }
  }

  function chooseScene(value: Scene, servicePosition = position) {
    const placement = value === 'all' ? undefined : value === 'banner' ? 'home_banner' : servicePosition
    setScene(value)
    setPosition(servicePosition)
    void generate({ ...(submitted ?? defaults), placement })
  }

  async function useSnapshot(action: 'page' | 'export', page?: number) {
    if (!snapshot || status !== 'idle' || (action === 'export' && !canExport)) return
    const id = ++request.current
    setFailure(undefined)
    setStatus(action)
    try {
      if (Date.now() >= snapshot.expiresAt) throw new ApiError(410, 'expired', '报告已过期')
      if (action === 'page') {
        const data = await serviceApi.readReport(school, snapshot.data.id, page, snapshot.data.report.pagination.size)
        if (request.current === id) setSnapshot({ ...snapshot, data })
      } else {
        const response = await serviceApi.exportReport(school, snapshot.data.id)
        if (request.current !== id) return
        const url = URL.createObjectURL(new Blob([response], { type: 'text/csv;charset=utf-8' }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = 'linjian-operation-report.csv'
        anchor.click()
        setTimeout(() => URL.revokeObjectURL(url), 0)
      }
    } catch (cause) {
      if (request.current === id) fail(cause, action)
    } finally {
      if (request.current === id) setStatus('idle')
    }
  }

  const schoolName = (id: string) => schools?.find(entry => entry.id === id)?.name ?? id
  const applied = submitted ?? defaults
  const pending = draft.start !== applied.start || draft.end !== applied.end || draft.schoolId !== applied.schoolId || draft.resourceId !== applied.resourceId
  const panel = <div className="operation-report">
    <ReportFilters school={school} schools={schools} draft={draft} update={setDraft} scene={scene} position={position}
      advanced={advanced} setAdvanced={setAdvanced} setPosition={value => chooseScene('service', value)}
      submit={() => void generate({ ...draft, placement: scene === 'banner' ? 'home_banner' : scene === 'service' ? position : undefined })} generating={status === 'generate'} />
    {pending && <p role="status">筛选修改尚未应用，请点击「生成报告」。</p>}
    {failure && <Alert showIcon type={failure.kind === 'expired' ? 'warning' : 'error'} title={failure.message} />}
    {status === 'generate' && <div role="status"><Spin /> 正在生成报告…</div>}
    {!snapshot && !failure && status === 'idle' && <Empty description="尚未生成报告，请选择场景或点击「生成报告」。" />}
    {snapshot && <ReportResults key={snapshot.data.id} data={snapshot.data} criteria={snapshot.criteria} school={school} schoolName={schoolName}
      canExport={canExport} status={status} onPage={page => void useSnapshot('page', page)} onExport={() => void useSnapshot('export')} />}
  </div>
  return <section className="operation-report">
    <Space wrap><h2>运营效果报告</h2><Tag>{school ? `本校 · ${schoolName(school)}` : '平台范围'}</Tag></Space>
    <AdminPageTabs activeKey={scene} onTabClick={key => {
      const value = scenes.find(([id]) => id === key)?.[0]
      if (value && (value !== scene || !submitted)) chooseScene(value)
    }} items={scenes.map(([value, label]) => ({ key: value, label, children: value === scene ? panel : undefined }))} />
  </section>
}
