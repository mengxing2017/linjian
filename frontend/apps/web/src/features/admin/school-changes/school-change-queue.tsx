import { useId, useRef, useState, type ComponentRef, type MouseEvent, type Ref } from 'react'
import { Alert, Button, Card, Empty, Select, Table, Tag } from 'antd'
import dayjs from 'dayjs'
import { DatePicker } from '../../../shared/date-picker'
import { formatLocalDateTime } from '../../../shared/format-date'
import type { SchoolChangeStatus, SchoolChangeSummary } from './api'

export const statusLabels: Record<SchoolChangeStatus, string> = { pending: '待审', approved: '已通过', rejected: '已驳回', cancelled: '已撤回', invalidated: '已失效' }
const statusColors = { pending: 'gold', approved: 'green', rejected: 'red', cancelled: 'default', invalidated: 'default' }
export const initialFilters = { status: 'pending' as SchoolChangeStatus, from: '', to: '' }
export type QueueFilters = typeof initialFilters

export function StatusTag({ status }: { status: SchoolChangeStatus }) {
  return <Tag color={statusColors[status]}>{statusLabels[status]}</Tag>
}

export function QueueFilterForm({ disabled, onApply, accountId, onClearAccount }: {
  disabled: boolean; onApply: (value: QueueFilters) => void; accountId?: string; onClearAccount?: () => void
}) {
  const id = useId()
  const endDateRef = useRef<ComponentRef<typeof DatePicker>>(null)
  const [draft, setDraft] = useState(initialFilters)
  const [invalid, setInvalid] = useState(false)
  function change(change: Partial<QueueFilters>) {
    setDraft(current => ({ ...current, ...change }))
    setInvalid(false)
  }
  return <Card size="small">
    <form onSubmit={event => {
      event.preventDefault()
      if (disabled) return
      if (draft.from && draft.to && draft.from > draft.to) {
        setInvalid(true)
        endDateRef.current?.focus()
        return
      }
      onApply(draft)
    }}>
      <div className="school-change-filters">
        <div className="school-change-field"><label htmlFor={`${id}-status`}>申请状态</label>
          <Select id={`${id}-status`} value={draft.status} disabled={disabled} onChange={status => change({ status })}
            options={Object.entries(statusLabels).map(([value, label]) => ({ value, label }))} />
        </div>
        <div className="school-change-field"><label htmlFor={`${id}-from`}>提交起始日</label>
          <DatePicker id={`${id}-from`} placeholder="选择起始日" format="YYYY-MM-DD" value={draft.from ? dayjs(draft.from) : null} disabled={disabled}
            onChange={date => change({ from: date?.format('YYYY-MM-DD') ?? '' })} />
        </div>
        <div className="school-change-field"><label htmlFor={`${id}-to`}>提交截止日</label>
          <DatePicker ref={endDateRef} id={`${id}-to`} placeholder="选择截止日" format="YYYY-MM-DD" value={draft.to ? dayjs(draft.to) : null} disabled={disabled}
            aria-invalid={invalid} status={invalid ? 'error' : undefined} aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={date => change({ to: date?.format('YYYY-MM-DD') ?? '' })} />
        </div>
        <div className="school-change-filter-actions">
          <Button disabled={disabled} onClick={() => { setDraft(initialFilters); setInvalid(false); onApply(initialFilters) }}>重置</Button>
          <Button disabled={disabled} type="primary" htmlType="submit">查询</Button>
        </div>
      </div>
      {accountId && <div className="school-change-filter-actions">
        <Tag className="school-change-scope">当前仅查看账号 {accountId}</Tag>
        {onClearAccount && <Button size="small" type="link" disabled={disabled} onClick={onClearAccount}>查看全部账号</Button>}
      </div>}
      {invalid && <Alert id={`${id}-error`} type="error" title="提交截止日不能早于提交起始日。" />}
    </form>
  </Card>
}

function QueueTime({ value }: { value: string }) {
  const formatted = formatLocalDateTime(value)
  const [day, time] = formatted.split(' ')
  return <time className="school-change-time" dateTime={value} title={formatted}>{day}{time && <span>{time.slice(0, 5)}</span>}</time>
}

export function QueueList({ filters, rows, page, more, loading, busy, error, refreshRef, onRefresh, onPage, onOpen }: {
  filters: QueueFilters; rows: SchoolChangeSummary[]; page: number; more: boolean; loading: boolean; busy: boolean; error: string
  refreshRef: Ref<HTMLButtonElement>; onRefresh: () => void; onPage: (page: number) => void
  onOpen: (id: string, event: MouseEvent<HTMLElement>) => void
}) {
  return <Card title="申请列表" extra={<Button ref={refreshRef} disabled={busy} onClick={onRefresh}>刷新列表</Button>}>
    <p className="school-change-muted" aria-live="polite">{statusLabels[filters.status]}{(filters.from || filters.to) && ` · ${filters.from || '不限'} ～ ${filters.to || '不限'}`}</p>
    {error ? <Alert type="error" showIcon title="申请列表读取失败" description={error} action={<Button onClick={onRefresh}>重试列表</Button>} /> :
      <div role="region" aria-label="申请列表，可横向滚动" tabIndex={0} className="school-change-table">
        <Table style={{ minWidth: 715 }} rowKey="id" loading={loading} dataSource={rows} pagination={false} locale={{ emptyText: loading ? '正在读取申请…' : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合当前条件的申请。可调整筛选条件后再查询。" /> }} columns={[
          { title: '申请人账号', dataIndex: 'account_id', width: 166, render: value => <span className="school-change-account">{value}</span> },
          { title: '换校方向', render: (_, row) => <div className="school-change-schools"><strong>目标：{row.to_school_name}</strong><span>来源：{row.from_school_name}</span></div> },
          { title: '状态', dataIndex: 'status', width: 85, render: (status: SchoolChangeStatus) => <StatusTag status={status} /> },
          { title: '提交时间', dataIndex: 'submitted_at', width: 105, render: value => <QueueTime value={value} /> },
          { title: '审核截止', dataIndex: 'review_due_at', width: 105, render: value => <QueueTime value={value} /> },
          { title: '操作', width: 108, render: (_, row) => <Button type="link" disabled={busy || loading} onClick={event => onOpen(row.id, event)}>查看申请</Button> },
        ]} />
      </div>}
    <div className="school-change-toolbar">
      <span aria-live="polite">第 {page} 页{!loading && !error && ` · 本页 ${rows.length} 条`}</span>
      <div className="school-change-filter-actions"><Button disabled={page <= 1 || loading || busy} onClick={() => onPage(page - 1)}>上一页</Button><Button disabled={!more || loading || busy || !!error} onClick={() => onPage(page + 1)}>下一页</Button></div>
    </div>
  </Card>
}
