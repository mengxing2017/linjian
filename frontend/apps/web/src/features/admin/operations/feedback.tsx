import { formatAdminDateTime } from '../../../shared/format-date'
import { LocalDateTimePicker } from '../../../shared/date-picker'
import { PaginationControls } from '../../../shared/pagination-controls'
import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Drawer, Image, Input, Modal, Select, Space, Table } from 'antd'
import { operationsApi as api, type Feedback, type Filters } from './api'
import { actionColumn, RowActions } from '../../../shared/row-actions'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { ThumbnailGallery } from '../../../shared/image-thumbnail'
import dayjs from 'dayjs'
import './filter-grid.css'
const types = { product_suggestion: '产品建议', bug_report: 'bug反馈', other: '其他建议' }
const states = { open: '待处理', resolved: '已处理', dismissed: '已驳回' }
export function OperationFeedback({ school, canDelete }: { school: string; canDelete: boolean }) {
  const capture = useOperationScope(school)
  const pending = useRef(false)
  const [filters, setFilters] = useState<Filters>({ page: 1, size: 20 }), [selected, setSelected] = useState<Feedback>(), [error, setError] = useState('')
  const q = useQuery({ queryKey: ['linjian', 'operations-feedback', school, filters], queryFn: ({ signal }) => api.feedback(school, filters, signal) })
  useEffect(() => { const id = new URLSearchParams(window.location.search).get('feedback'); if (id) void api.feedbackDetail(school, id).then(setSelected).catch(e => setError(e.message)) }, [school])
  function change(v: Partial<Filters>) { setFilters({ ...filters, ...v, page: 1 }) }
  function remove(value: Feedback) {
    const active = capture()
    Modal.confirm({ title: '确认删除此反馈？', content: '删除后将不再显示，操作会记录审计。', onOk: async () => {
      if (!active() || pending.current) return
      pending.current = true; setError('')
      try {
        await api.deleteFeedback(school, value.id, value.revision)
        if (!active()) return
        notifySuccess('反馈已删除'); setSelected(undefined)
        await refreshAfterWrite(() => q.refetch(), () => { if (active()) setError('反馈已删除，列表刷新失败，请刷新查看') })
      } catch (failure) { if (active()) setError(failure instanceof Error ? failure.message : '删除失败'); throw failure }
      finally { pending.current = false }
    } })
  }
  const advancedCount = [filters.contact, filters.user, filters.starts_at, filters.ends_at].filter(Boolean).length
  const clearAdvanced = () => change({ contact: undefined, user: undefined, starts_at: undefined, ends_at: undefined })
  return <section><div className="admin-filter-layout admin-feedback-filters"><Space wrap>
    <Input aria-label="正文查询" placeholder="问题和建议" value={filters.search ?? ''} onChange={e => change({ search: e.target.value })} />
    <Select aria-label="类型筛选" style={{ width: 150 }} value={filters.feedback_type ?? ''} options={[{ value: '', label: '全部反馈类型' }, ...Object.entries(types).map(([value, label]) => ({ value, label }))]} onChange={feedback_type => change({ feedback_type })} />
    <Select aria-label="处理状态筛选" style={{ width: 150 }} value={filters.status ?? ''} options={[{ value: '', label: '全部处理状态' }, ...Object.entries(states).map(([value, label]) => ({ value, label }))]} onChange={status => change({ status })} />
    <Button onClick={() => setFilters({ page: 1, size: 20 })}>重置筛选</Button><Button onClick={() => void q.refetch()}>刷新</Button>
  </Space><div className="admin-feedback-advanced"><details><summary>更多筛选{advancedCount ? `（已应用 ${advancedCount} 项）` : ''}</summary>
    <div className="admin-filter-grid">
      <label>联系方式<Input aria-label="联系方式查询" value={filters.contact ?? ''} onChange={event => change({ contact: event.target.value })} /></label>
      <label>反馈用户<Input aria-label="用户查询" placeholder="昵称或 ID" value={filters.user ?? ''} onChange={event => change({ user: event.target.value })} /></label>
      <label>提交时间自<LocalDateTimePicker aria-label="提交时间自" value={filters.starts_at ? dayjs(filters.starts_at).format('YYYY-MM-DDTHH:mm') : ''} onChange={value => change({ starts_at: value ? new Date(value).toISOString() : undefined })} /></label>
      <label>提交时间至<LocalDateTimePicker aria-label="提交时间至" value={filters.ends_at ? dayjs(filters.ends_at).format('YYYY-MM-DDTHH:mm') : ''} onChange={value => change({ ends_at: value ? new Date(value).toISOString() : undefined })} /></label>
      <Button disabled={!advancedCount} onClick={clearAdvanced}>清除更多筛选</Button>
    </div><small className="admin-filter-hint">输入使用浏览器本地时间，列表使用北京时间。</small>
  </details>{advancedCount > 0 && <Button className="admin-feedback-collapsed-clear" size="small" type="link" onClick={clearAdvanced}>清除更多筛选</Button>}</div></div>{(error || q.error) && <Alert type="error" title={error || q.error?.message} />}
    <Table<Feedback> className="linjian-data-table" tableLayout="fixed" rowKey="id" loading={q.isFetching} dataSource={q.data?.items} pagination={false} scroll={{ x: 1070 }} columns={[
      { title: '反馈类型', width: 120, render: (_, r) => types[r.feedback_type] },
      { title: '问题和建议', dataIndex: 'content', ellipsis: true, width: 240 },
      { title: '图片', width: 140, render: (_, r) => <ThumbnailGallery key={`${school}:${r.id}`} sources={r.images} label="反馈图片" width={50} showCount /> },
      { title: '反馈用户', width: 130, ellipsis: true, render: (_, r) => r.reporter_name || '—' },
      { title: '处理状态', width: 120, render: (_, r) => states[r.state] },
      { title: '提交时间（北京时间）', width: 180, render: (_, r) => formatAdminDateTime(r.created_at) },
      actionColumn<Feedback>({ width: 140, render: (r) => <RowActions label={r.reporter_name || r.id} actions={[
        { key: 'detail', label: '详情', onClick: () => { void api.feedbackDetail(school, r.id).then(setSelected).catch(e => setError(e.message)) } },
        ...(canDelete ? [{ key: 'delete', label: '删除', danger: true, onClick: () => remove(r) }] : []),
      ]} /> }),
    ]} />
    <PaginationControls page={filters.page ?? 1} more={q.data?.page?.has_more} busy={q.isFetching} subject="反馈" change={page => setFilters({ ...filters, page })} />
    <Drawer open={!!selected} size="large" title="详情" onClose={() => setSelected(undefined)}>{selected && <Space orientation="vertical"><p>反馈类型：{types[selected.feedback_type]}</p><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected.content}</p><p>联系方式：{selected.contact || '未填写'}</p><p>反馈用户：{selected.reporter_name}（{selected.account_id}）</p><p>处理状态：{states[selected.state]}</p><p>IP：{selected.submitted_ip || '未记录'}</p><p>提交时间：{formatAdminDateTime(selected.created_at)}</p><p>更新时间：{formatAdminDateTime(selected.updated_at)}</p><Image.PreviewGroup>{selected.images.map(src => <Image key={src} src={src} width={180} />)}</Image.PreviewGroup>{canDelete && <Button danger onClick={() => remove(selected)}>删除</Button>}</Space>}</Drawer>
  </section>
}
