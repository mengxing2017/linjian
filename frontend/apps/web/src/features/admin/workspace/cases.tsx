import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Empty, Input, Pagination, Select, Space, Spin, Tag } from 'antd'
import { formatAdminDateTime } from '../../../shared/format-date'
import { EmojiText } from '../../../shared/emoji/emoji-text'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { ApiError, reportWorkbench, type ReportQueueFilter, type ReportTarget } from './api'
import { ReportCaseDetail, reportReasonLabels, reportStateLabels, targetStatusLabels } from './report-case-detail'
import { useSchoolPermission } from './permissions-context'
import './report-workbench.css'

const pageSize = 12
const permissions = ['content.case.read', 'content.case.resolve', 'content.post.read', 'content.post.visibility', 'content.post.delete', 'content.comment.read', 'content.comment.visibility', 'content.comment.delete']
const denied = (error: unknown) => error instanceof ApiError && [401, 403].includes(error.status)

type Props = { school: string; commentId?: string; refresh: () => Promise<void> }

export function Cases(props: Props) {
  const can = useSchoolPermission()
  if (!can('content.case.read')) return <Alert type="warning" title="无权限查看举报" />
  const policy = permissions.filter(can).join(':')
  return <ReportQueueView key={`${props.school}:${props.commentId ?? ''}:${policy}`} {...props} policy={policy} />
}

function ReportQueueView({ school, commentId, refresh, policy }: Props & { policy: string }) {
  const cache = useQueryClient()
  const [filter, setFilter] = useState<ReportQueueFilter>({ state: 'open', sort: 'oldest', page: 1 })
  const [search, setSearch] = useState('')
  const [selection, setSelection] = useState<string>()
  const [outcome, setOutcome] = useState('')
  const dateInvalid = Boolean(filter.created_from && filter.created_to && filter.created_from > filter.created_to)
  const queue = useQuery({
    queryKey: ['report-workbench', school, policy, commentId, filter],
    queryFn: ({ signal }) => reportWorkbench.queue(school, { ...filter, size: pageSize, comment_id: commentId }, signal),
    enabled: !dateInvalid, gcTime: 0, retry: false, refetchOnMount: 'always',
  })
  const rows = dateInvalid || queue.error ? [] : queue.data?.items ?? []
  const id = selection || rows[0]?.id
  const capture = useOperationScope(`${school}:${id}:${JSON.stringify(filter)}`)
  const detail = useQuery({
    queryKey: ['report-workbench-detail', school, policy, id],
    queryFn: ({ signal }) => reportWorkbench.detail(school, id!, signal),
    enabled: Boolean(id) && !denied(queue.error), gcTime: 0, retry: false, refetchOnMount: 'always',
  })
  const update = (diff: ReportQueueFilter) => {
    setSelection(undefined)
    setOutcome('')
    setFilter(previous => ({ ...previous, page: 1, ...diff }))
  }
  const total = (filter.state === 'closed' ? queue.data?.closed_count : queue.data?.open_count) ?? 0
  const page = filter.page ?? 1
  useEffect(() => {
    if (queue.data && !dateInvalid && page > 1 && (page - 1) * pageSize >= total) {
      setFilter(previous => ({ ...previous, page: Math.max(1, Math.ceil(total / pageSize)) }))
    }
  }, [dateInvalid, page, queue.data, total])

  if (denied(queue.error)) return <Alert type="warning" title="登录或举报查看权限已变更" />

  const refreshResult = async (advance: boolean, summary: string) => {
    const active = capture()
    if (id) setSelection(id)
    setOutcome(summary)
    const index = rows.findIndex(item => item.id === id)
    const [updated] = await Promise.all([
      queue.refetch({ throwOnError: true }), detail.refetch({ throwOnError: true }), refresh(),
      cache.invalidateQueries({ queryKey: ['business', school, 'comments'] }),
    ])
    if (active() && advance && filter.state === 'open') {
      const items = updated.data?.items ?? []
      const next = items[Math.max(0, index)] ?? items.at(-1)
      if (next) setSelection(next.id)
    }
  }

  return <section className="report-workbench" aria-label={commentId ? '关联举报' : '举报管理'}>
    {!commentId && <p className="report-intro">查看举报证据和当前内容，在同一页面完成处置与结案。</p>}
    <form className="report-filters" aria-label="筛选举报" onSubmit={event => { event.preventDefault(); update({ search: search.trim() }) }}>
      {!commentId && <Select<ReportTarget | ''> aria-label="举报目标" value={filter.target_type ?? ''} onChange={value => update({ target_type: value || undefined })} options={[{ value: '', label: '全部目标' }, { value: 'post', label: '帖子' }, { value: 'comment', label: '评论' }]} />}
      <Input.Search aria-label="搜索举报" value={search} maxLength={200} onChange={event => setSearch(event.target.value)} onSearch={value => update({ search: value.trim() })} placeholder="搜索编号、理由或可见内容" />
      <Input type="date" aria-label="举报开始日期" value={filter.created_from ?? ''} onChange={event => update({ created_from: event.target.value })} />
      <Input type="date" aria-label="举报结束日期" value={filter.created_to ?? ''} onChange={event => update({ created_to: event.target.value })} />
      <Select aria-label="举报时间排序" value={filter.sort} onChange={sort => update({ sort })} options={[{ value: 'oldest', label: '最早优先' }, { value: 'newest', label: '最新优先' }]} />
      <Button onClick={() => { setSearch(''); setSelection(undefined); setOutcome(''); setFilter({ state: 'open', sort: 'oldest', page: 1 }) }}>清空筛选</Button>
    </form>
    {dateInvalid && <Alert type="warning" title="开始日期不能晚于结束日期" />}
    {outcome && <Alert type="success" title={outcome} showIcon />}
    <div className="report-layout">
      <section className="report-card" aria-label="举报队列">
        <header className="report-card-header"><h3>举报队列</h3><Space wrap>
          <Button aria-pressed={filter.state === 'open'} type={filter.state === 'open' ? 'primary' : 'default'} onClick={() => update({ state: 'open' })}>待处理 {queue.data?.open_count ?? ''}</Button>
          <Button aria-pressed={filter.state === 'closed'} type={filter.state === 'closed' ? 'primary' : 'default'} onClick={() => update({ state: 'closed' })}>已结案 {queue.data?.closed_count ?? ''}</Button>
        </Space></header>
        {queue.error ? <Alert type="error" title="举报队列读取失败" action={<Button onClick={() => void queue.refetch()}>重试</Button>} />
          : queue.isFetching && !queue.data ? <Spin /> : rows.length ? <ul className="report-rows">
            {rows.map(item => <li key={item.id}><button type="button" className="report-row" aria-current={item.id === id} onClick={() => { setSelection(item.id); setOutcome('') }}>
              <span><Tag>{item.target_type === 'post' ? '帖子' : '评论'}</Tag><Tag color={item.state === 'open' ? 'gold' : 'default'}>{reportStateLabels[item.state]}</Tag>{item.target_status && <Tag>{targetStatusLabels[item.target_status]}</Tag>}</span>
              <strong><EmojiText text={item.target_label || `${item.target_type === 'post' ? '帖子' : '评论'}举报`} /></strong>
              <span className="report-muted">{(item.reason_category && reportReasonLabels[item.reason_category]) || item.content || '未填写说明'}</span>
              <span className="report-muted">{formatAdminDateTime(item.created_at)}{item.state !== 'open' && ` · ${item.handled_by_name || '处理人未留存'}`}</span>
            </button></li>)}
          </ul> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有符合筛选条件的举报" />}
        {total > pageSize && <Pagination className="report-pagination" simple current={page} total={total} pageSize={pageSize} onChange={next => update({ page: next })} />}
      </section>
      <section className="report-card" aria-label="举报详情">
        {detail.error && (denied(detail.error) || !detail.data) ? <Alert type="error" title={denied(detail.error) ? '登录或举报查看权限已变更' : '举报详情读取失败'} action={!denied(detail.error) && <Button onClick={() => void detail.refetch()}>重试</Button>} />
          : detail.data?.id === id && detail.data?.school_id === school ? <ReportCaseDetail key={id} record={detail.data} refreshResult={refreshResult}
            reload={async () => { await detail.refetch({ throwOnError: true }) }}
            selectRelated={!commentId ? () => update(detail.data?.target_type === 'comment' ? { state: 'open', comment_id: detail.data.comment_id ?? undefined, post_id: undefined, target_type: 'comment' } : { state: 'open', post_id: detail.data?.post_id ?? undefined, comment_id: undefined, target_type: 'post' }) : undefined} />
          : detail.isFetching ? <Spin /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="请选择一条举报查看详情" />}
      </section>
    </div>
  </section>
}
