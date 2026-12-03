import { useState } from 'react'
import { Alert, Button, Space } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { PaginationControls } from '../../shared/pagination-controls'
import { communityApi, type Comment, type CommentThread, type CommentContext } from './api'
import { CommentCard } from './comment-card'

export function CommentThreadView({ thread, school, postId, userId, busy, context, onReply, onDelete, onContext }: {
  thread: CommentThread
  school: string
  postId: string
  userId: string
  busy: boolean
  context?: CommentContext
  onReply: (item: Comment) => void
  onDelete: (item: Comment) => void
  onContext: (id: string) => void
}) {
  const [expanded, setExpanded] = useState(!!context)
  const [page, setPage] = useState(context?.page.number ?? 1)
  const replies = useQuery({
    queryKey: ['business', school, 'comment-replies', postId, thread.id, userId, page],
    queryFn: () => communityApi.commentReplies(school, thread.id, page),
    enabled: expanded,
    initialData: context && context.page.number === page ? { items: context.replies, page: context.page } : undefined,
    gcTime: 0,
    staleTime: 0,
  })
  const items = expanded ? (replies.data?.items ?? []) : thread.replies
  const card = (item: Comment) => <CommentCard key={item.id} item={item} userId={userId} busy={busy}
    highlight={context?.target_id} anchorPrefix={context ? 'web-context-comment-' : 'web-comment-'}
    onReply={onReply} onDelete={onDelete} onContext={onContext} />
  return <section className="community-comment-thread" aria-label="评论对话">
    {thread.root ? card(thread.root) : <p className="community-comment-unavailable">原评论已不可用</p>}
    <div className="community-comment-replies">
      {items.map(card)}
      {expanded && replies.error && <Alert type="error" title={replies.error.message} action={<Button onClick={() => void replies.refetch()}>重试回复</Button>} />}
      <Space wrap>
        {!expanded && (thread.reply_count > 0 || thread.replies.length > 0) && <Button disabled={busy} onClick={() => setExpanded(true)}>展开回复（{thread.reply_count}）</Button>}
        {expanded && <Button onClick={() => setExpanded(false)}>收起回复</Button>}
      </Space>
      {expanded && <PaginationControls page={page} more={replies.data?.page?.has_more} busy={replies.isFetching}
        change={setPage} subject="回复" />}
    </div>
  </section>
}
