import { navigationPagination } from '../../../shared/navigation'
import { Button, Table } from 'antd'
import type { Metrics, StatisticsReport } from './api'
import { metricNames, metricUnit, formatValue, shanghai } from './metrics'
import { labels } from './views'

export function PeriodTable({ report, metricKeys, columnNames, onSelect, compact, showUnits }: {
  report: StatisticsReport
  metricKeys: (keyof Metrics)[]
  columnNames?: Partial<Record<keyof Metrics, string>>
  onSelect?: (date: string) => void
  compact?: boolean
  showUnits?: boolean
}) {
  return <Table
    size="small"
    rowKey="key"
    dataSource={report.buckets}
    pagination={{ ...navigationPagination, pageSize: 20, showSizeChanger: false }}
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
        title: columnNames?.[key] ?? metricNames[key], key,
        render: (_: unknown, bucket: (typeof report.buckets)[number]) => {
          if (compact && bucket.state === 'future') return ''
          const value = bucket.metrics[key]
          return `${formatValue(value)}${showUnits && value != null ? metricUnit(key) : ''}`
        },
      })),
    ]}
  />
}
