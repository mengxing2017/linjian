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
  return <section><h2>投诉反馈</h2><Space wrap>
    <Input aria-label="正文查询" placeholder="问题和建议" value={filters.search ?? ''} onChange={e => change({ search: e.target.value })} />
    <Input aria-label="联系方式查询" placeholder="联系方式" value={filters.contact ?? ''} onChange={e => change({ contact: e.target.value })} />
    <Input aria-label="用户查询" placeholder="用户昵称或ID" value={filters.user ?? ''} onChange={e => change({ user: e.target.value })} />
    <Select aria-label="类型筛选" style={{ width: 150 }} value={filters.feedback_type ?? ''} options={[{ value: '', label: '全部反馈类型' }, ...Object.entries(types).map(([value, label]) => ({ value, label }))]} onChange={feedback_type => change({ feedback_type })} />
    <Select aria-label="处理状态筛选" style={{ width: 150 }} value={filters.status ?? ''} options={[{ value: '', label: '全部处理状态' }, ...Object.entries(states).map(([value, label]) => ({ value, label }))]} onChange={status => change({ status })} />
    <label>提交时间自<LocalDateTimePicker onChange={value => change({ starts_at: value ? new Date(value).toISOString() : undefined })} /></label>
    <label>提交时间至<LocalDateTimePicker onChange={value => change({ ends_at: value ? new Date(value).toISOString() : undefined })} /></label>
    <Button onClick={() => setFilters({ page: 1, size: 20 })}>重置筛选</Button><Button onClick={() => void q.refetch()}>刷新</Button>
  </Space>{(error || q.error) && <Alert type="error" title={error || q.error?.message} />}
    <Table<Feedback> className="linjian-data-table" tableLayout="fixed" rowKey="id" loading={q.isFetching} dataSource={q.data?.items} pagination={false} scroll={{ x: 1780 }} columns={[
      { title: '反馈类型', width: 120, render: (_, r) => types[r.feedback_type] },
      { title: '问题和建议', dataIndex: 'content', ellipsis: true, width: 240 }, { title: '联系方式', width: 180, dataIndex: 'contact' },
      { title: '图片', width: 240, render: (_, r) => <ThumbnailGallery key={`${school}:${r.id}`} sources={r.images} label="反馈图片" width={50} showCount /> },
      { title: '反馈用户', width: 220, render: (_, r) => <span>{r.reporter_name}<br />{r.account_id}</span> },
      { title: '处理状态', width: 120, render: (_, r) => states[r.state] }, { title: 'IP', width: 160, render: (_, r) => r.submitted_ip || '未记录' },
      { title: '提交时间', width: 180, render: (_, r) => formatAdminDateTime(r.created_at) }, { title: '更新时间', width: 180, render: (_, r) => formatAdminDateTime(r.updated_at) },
      actionColumn<Feedback>({ width: 140, render: (r) => <RowActions label={r.reporter_name || r.id} actions={[
        { key: 'detail', label: '详情', onClick: () => { void api.feedbackDetail(school, r.id).then(setSelected).catch(e => setError(e.message)) } },
        ...(canDelete ? [{ key: 'delete', label: '删除', danger: true, onClick: () => remove(r) }] : []),
      ]} /> }),
    ]} />
    <PaginationControls page={filters.page ?? 1} more={q.data?.page?.has_more} busy={q.isFetching} subject="反馈" change={page => setFilters({ ...filters, page })} />
    <Drawer open={!!selected} size="large" title="详情" onClose={() => setSelected(undefined)}>{selected && <Space orientation="vertical"><p>反馈类型：{types[selected.feedback_type]}</p><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{selected.content}</p><p>联系方式：{selected.contact || '未填写'}</p><p>反馈用户：{selected.reporter_name}（{selected.account_id}）</p><p>处理状态：{states[selected.state]}</p><p>IP：{selected.submitted_ip || '未记录'}</p><p>提交时间：{formatAdminDateTime(selected.created_at)}</p><p>更新时间：{formatAdminDateTime(selected.updated_at)}</p><Image.PreviewGroup>{selected.images.map(src => <Image key={src} src={src} width={180} />)}</Image.PreviewGroup>{canDelete && <Button danger onClick={() => remove(selected)}>删除</Button>}</Space>}</Drawer>
  </section>
}
