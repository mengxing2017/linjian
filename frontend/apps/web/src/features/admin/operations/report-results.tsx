import { navigationPagination } from '../../../shared/navigation'
import { useState } from 'react'
import { Alert, Button, Card, Descriptions, Drawer, Empty, Space, Statistic, Table, Tag } from 'antd'
import type { OperationReport } from './api'
import { toBeijingInput } from '../../../shared/beijing-time'

export const placementLabels = { home_banner: '首页横幅', home_shortcut: '首页快捷入口', more_services: '更多服务', service_detail: '服务详情' }
export type Placement = keyof typeof placementLabels
type ReportData = OperationReport['report']
type ReportRow = ReportData['rows'][number]
const formatNumber = new Intl.NumberFormat('zh-CN')
const count = (value: number) => formatNumber.format(value)
const ratio = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(2)}%`
const positionName = (value: string) => placementLabels[value as Placement] ?? (value || '—')
const channelNames: Record<string, string> = { copy_link: '复制链接', qr_code: '展示二维码', mini_program: '打开小程序', web_view: '打开网页' }

function ReportTrend({ trends }: { trends: ReportData['trends'] }) {
  const [series, setSeries] = useState<'views' | 'clicks'>('views')
  const max = Math.max(1, ...trends.map(row => row[series]))
  const metric = series === 'views' ? '曝光' : '点击'
  return <Card size="small" title="日趋势" extra={<Space role="group" aria-label="趋势指标">
    <Button size="small" aria-pressed={series === 'views'} onClick={() => setSeries('views')}>曝光</Button>
    <Button size="small" aria-pressed={series === 'clicks'} onClick={() => setSeries('clicks')}>点击</Button>
  </Space>}>
    {trends.length ? <ul className="operation-report-trend" aria-label={`${metric}日趋势`} tabIndex={0}>
      {trends.map(row => <li key={row.day} aria-label={`${row.day} ${metric} ${count(row[series])} 次`}>
        <span>{count(row[series])}</span>
        <span className="operation-report-bar-track" aria-hidden="true"><span className="operation-report-bar" style={{ height: `${row[series] / max * 100}%` }} /></span>
        <time dateTime={row.day} title={row.day}>{row.day.slice(5)}</time>
      </li>)}
    </ul> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无趋势数据" />}
  </Card>
}

function RowDetail({ row, schoolName, close }: { row?: ReportRow; schoolName: (id: string) => string; close: () => void }) {
  const kind = row && 'channel_kind' in row.dimensions ? row.dimensions.channel_kind : row?.channel
  const channel = typeof kind === 'string' && Object.hasOwn(channelNames, kind) ? kind : row?.channel ?? ''
  const navigation = channel === 'mini_program' || channel === 'web_view'
  return <Drawer title="资源明细" open={Boolean(row)} onClose={close}>
    {row && <><Descriptions column={1} size="small" items={[
      { key: 'resource', label: '资源', children: row.dimensions.title || row.resource_id },
      { key: 'id', label: '资源 ID', children: row.resource_id },
      { key: 'school', label: '学校', children: schoolName(row.school_id) },
      { key: 'day', label: '日期', children: row.day },
      { key: 'placement', label: '展示位置', children: positionName(row.dimensions.placement) },
      { key: 'channel', label: '访问方式', children: row.channel ? channelNames[channel] ?? row.channel : '—' },
      { key: 'version', label: '目标版本', children: row.target_version || '—' },
    ]} />
    {row.channel && Object.hasOwn(channelNames, channel) ? <Descriptions title="访问阶段" column={1} size="small" items={[
      ...(navigation ? [{ key: 'api', label: '接口调用成功', children: count(row.api_success) }, { key: 'cancel', label: '取消', children: count(row.cancel) }] : []),
      ...(channel === 'copy_link' ? [{ key: 'copy', label: '复制成功', children: count(row.copy_success) }] : []),
      ...(channel === 'qr_code' ? [{ key: 'qr', label: '二维码展示', children: count(row.qr_displayed) }] : []),
      ...(channel === 'web_view' ? [{ key: 'load', label: '网页加载成功', children: count(row.webview_loaded) }, { key: 'load-fail', label: '网页加载失败', children: count(row.webview_failed) }] : []),
      { key: 'fail', label: '失败', children: count(row.fail) },
      { key: 'unreported', label: '未回传', children: count(row.unreported) },
    ]} /> : <p>访问阶段：不适用</p>}
    <p>{row.dimensions.placement === 'home_banner' ? '现有横幅数据无法区分点图放大与查看详情。' : '访问阶段成功不代表已成交或已完成服务。'}</p></>}
  </Drawer>
}

export function ReportResults({ data, criteria, school, schoolName, canExport, status, onPage, onExport }: {
  data: OperationReport; criteria: { start: string; end: string; schoolId: string; resourceId: string; placement?: Placement };
  school?: string; schoolName: (id: string) => string; canExport: boolean; status: string; onPage: (page: number) => void; onExport: () => void;
}) {
  const [rowDetail, setRowDetail] = useState<ReportRow>()
  const { coverage, summary, trends, rows, pagination, notice } = data.report
  const selectedSchool = criteria.schoolId ? schoolName(criteria.schoolId) : '全部学校'
  const hasRows = pagination.total > 0
  return <section className="operation-report" aria-label="报表结果">
    <div className="operation-report-heading">
      <div><h3>触达总览</h3><Space wrap><Tag>{school ? `本校 · ${schoolName(school)}` : `平台 · ${selectedSchool}`}</Tag>
        <Tag>{criteria.placement ? placementLabels[criteria.placement] : '全部位置'}</Tag>
        <span>{criteria.start} 至 {criteria.end}（含，北京时间）</span>
      </Space>{criteria.resourceId.trim() && <p>资源 ID：{criteria.resourceId.trim()}</p>}</div>
      {canExport && <Button loading={status === 'export'} disabled={!hasRows || status !== 'idle'} onClick={onExport}>导出 CSV</Button>}
    </div>
    <Alert showIcon type={coverage.partial ? 'warning' : 'info'} title={coverage.notice} description={
      `可查询的数据从 ${toBeijingInput(coverage.available_from).replace('T', ' ')}（北京时间）开始。${coverage.partial ? '所选日期中有部分时间没有历史数据。' : '所选日期均在可查询的时间范围内。'}`
    } />
    <div className="operation-report-metrics">
      <Card size="small"><Statistic title="曝光次数" value={hasRows ? count(summary.views) : '—'} /></Card>
      <Card size="small"><Statistic title="点击次数" value={hasRows ? count(summary.clicks) : '—'} /></Card>
      <Card size="small"><Statistic title="点击 / 曝光" value={hasRows ? ratio(summary.ctr) : '—'} /></Card>
    </div>
    {criteria.placement === 'home_banner' && <p>横幅点击包含点图放大与「查看详情」，不等于详情访问。</p>}
    {notice && <p>{notice}</p>}
    <ReportTrend trends={trends} />
    <Card size="small" title="资源明细">
      <p>没有记录不等于没有访问。报告生成后约 10 分钟内可查看和导出。</p>
      <Table size="small" rowKey={row => JSON.stringify([row.day, row.school_id, row.resource_id, row.channel, row.target_version, row.dimension_key])}
        dataSource={rows} loading={status === 'page'} scroll={{ x: 760 }}
        locale={{ emptyText: '所选范围没有记录' }}
        pagination={{ ...navigationPagination, current: pagination.page, pageSize: pagination.size, total: pagination.total, showSizeChanger: false,
          disabled: status !== 'idle', onChange: onPage, showTotal: total => `共 ${count(total)} 条` }}
        columns={[
          { title: '日期', dataIndex: 'day', width: 110 },
          { title: '学校', render: (_, row) => schoolName(row.school_id) },
          { title: '资源', render: (_, row) => row.dimensions.title || row.resource_id },
          { title: '位置', render: (_, row) => positionName(row.dimensions.placement) },
          { title: '曝光', align: 'right', render: (_, row) => count(row.views) },
          { title: '点击', align: 'right', render: (_, row) => count(row.clicks) },
          { title: '点击 / 曝光', align: 'right', render: (_, row) => ratio(row.ctr) },
          { title: '详情', render: (_, row) => <Button type="link" aria-label={`查看 ${row.dimensions.title || row.resource_id} 明细`} onClick={() => setRowDetail(row)}>查看</Button> },
        ]} />
    </Card>
    <RowDetail row={rowDetail} schoolName={schoolName} close={() => setRowDetail(undefined)} />
  </section>
}
