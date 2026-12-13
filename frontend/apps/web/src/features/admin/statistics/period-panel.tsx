import { useState } from 'react'
import { Button, Space, Table } from 'antd'
import type { Metrics, StatisticsReport, StatisticsView } from './api'
import { metricNames, metricUnit, formatValue, shanghai } from './metrics'
import { TrendPanel } from './charts/trend-panel'
import { labels, metricGroups } from './views'

export function PeriodTable({ report, metricKeys, onSelect, compact, showUnits }: {
  report: StatisticsReport
  metricKeys: (keyof Metrics)[]
  onSelect?: (date: string) => void
  compact?: boolean
  showUnits?: boolean
}) {
  return <Table
    size="small"
    rowKey="key"
    dataSource={report.buckets}
    pagination={{ pageSize: 20, showSizeChanger: false }}
    scroll={{ x: compact ? 200 + metricKeys.length * 105 : 850 }}
    columns={[
      {
        title: '周期（北京时间）', key: 'period', width: 200,
        render: (_, bucket) => {
          const text = `${shanghai(bucket.start_at)}${bucket.state !== 'complete' ? `（${labels[bucket.state] ?? bucket.state}）` : ''}`
          return compact && (!onSelect || bucket.state === 'future') ? text : (
            <Button type="link" disabled={!onSelect || bucket.state === 'future'} onClick={() => onSelect?.(bucket.start_at)}>{text}</Button>
          )
        },
      },
      ...metricKeys.map((key) => ({
        title: metricNames[key], key,
        render: (_: unknown, bucket: (typeof report.buckets)[number]) => {
          if (compact && bucket.state === 'future') return ''
          const value = bucket.metrics[key]
          return `${formatValue(value)}${showUnits && value != null ? metricUnit(key) : ''}`
        },
      })),
    ]}
  />
}

export function PeriodPanel({
  report: r,
  view,
  comparison,
  onSelect: drill,
  exporting,
  canExport = true,
  onExport,
}: {
  report: StatisticsReport
  view: StatisticsView
  comparison: string
  onSelect: (date: string) => void
  canExport?: boolean
  exporting: boolean
  onExport: () => void
}) {
  const metricKeys = metricGroups[view]
  const [detailOpen, setDetailOpen] = useState(false)
  return (
    <>
      {view === 'activity' && (
          <>
            <TrendPanel
              report={r}
              view={view}
              comparison={comparison}
              onSelect={r.granularity === 'hour' ? undefined : drill}
            />
            <Space style={{ margin: '16px 0' }}>
              <Button onClick={() => setDetailOpen(!detailOpen)}>
                {detailOpen ? '收起周期明细' : '查看周期明细'}
              </Button>
              <Button disabled={!canExport} loading={exporting} onClick={onExport}>
                导出当前周期 CSV
              </Button>
            </Space>
            {detailOpen && (
              <PeriodTable report={r} metricKeys={metricKeys} onSelect={r.granularity === 'hour' ? undefined : drill} />
            )}
          </>
      )}
    </>
  )
}
