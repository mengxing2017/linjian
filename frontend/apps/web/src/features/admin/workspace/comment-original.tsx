import type { CommentDispositionEvent } from './api'
import { formatAdminDateTime } from '../../../shared/format-date'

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
