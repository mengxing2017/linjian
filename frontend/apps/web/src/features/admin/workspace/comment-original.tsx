import { useQuery } from '@tanstack/react-query'
import { Alert, Button } from 'antd'
import { workspace, type CommentDispositionEvent } from './api'
import { formatAdminDateTime } from '../../../shared/format-date'

export function CommentOriginal({ school, id }: { school: string; id: string }) {
  const query = useQuery({
    queryKey: ['business', school, 'comments', 'detail', id],
    queryFn: ({ signal }) => workspace.commentDetail(school, id, signal),
    staleTime: 0,
  })
  if (query.error) return <Alert type="error" title={query.error.message} action={<Button onClick={() => void query.refetch()}>重试</Button>} />
  if (!query.data) return <p role="status">正在加载评论…</p>
  return <div className="detail-section">
    <p className="review-full-text">{query.data.deleted ? '评论已软删除' : query.data.content}</p>
    <CommentDispositionHistory events={query.data.disposition_history} />
  </div>
}

export function CommentDispositionHistory({ events }: { events?: CommentDispositionEvent[] | null }) {
  return <section className="detail-section">
    <h3>处置历史</h3>
    {events?.length ? <ul>{events.map(event => <li key={event.id}>
      <p>{formatAdminDateTime(event.created_at)} · {event.action === 'comment.delete' ? '软删除' : event.detail.to === 'hidden' ? '隐藏' : '恢复显示'} · {event.actor_id ?? '未知操作人'}</p>
      {event.detail.reason && <p className="review-full-text">{event.detail.reason}</p>}
      {event.detail.case_id && <p>关联案件 {event.detail.case_id}</p>}
    </li>)}</ul> : <p>暂无处置记录</p>}
  </section>
}
