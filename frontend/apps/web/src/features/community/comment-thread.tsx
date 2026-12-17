import { useState } from 'react'
import { Alert, Button, Space } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { PaginationControls } from '../../shared/pagination-controls'
import { communityApi, isPersonallyHidden, type Comment, type CommentListItem, type CommentThread, type CommentContext } from './api'
import { CommentCard, type CommentLikeActions } from './comment-card'
import { HiddenContent, type ContentPreferences } from './content-preferences'

export function CommentThreadView({ thread, school, postId, userId, busy, context, onReply, onDelete, onContext, preferences, likes }: {
  thread: CommentThread
  school: string
  postId: string
  userId: string
  busy: boolean
  preferences?: ContentPreferences
  likes: CommentLikeActions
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
  const remaining = Math.max(0, thread.reply_count - thread.replies.filter(item => isPersonallyHidden(item) || item.audit_status === 'approved').length)
  const canExpand = thread.has_more_replies ?? (remaining > 0 || thread.replies.some(item => !isPersonallyHidden(item) && item.audit_status !== 'approved'))
  const card = (item: CommentListItem) => <CommentCard key={item.id} item={item} userId={userId} busy={busy}
    highlight={context?.target_id} anchorPrefix={context ? 'web-context-comment-' : 'web-comment-'}
    onReply={onReply} onDelete={onDelete} onContext={onContext} preferences={preferences} likes={likes} />
  return <section className="community-comment-thread" aria-label="评论对话">
    {thread.root ? card(thread.root) : thread.root_state === 'personally_hidden' && preferences
      ? <HiddenContent type="comment" id={thread.id} preferences={preferences} /> : <p className="community-comment-unavailable">原评论已不可用</p>}
    <div className="community-comment-replies">
      {items.map(card)}
      {expanded && replies.error && <Alert type="error" title={replies.error.message} action={<Button onClick={() => void replies.refetch()}>重试回复</Button>} />}
      <Space wrap>
        {!expanded && canExpand && <Button type="text" disabled={busy} onClick={() => setExpanded(true)}>{remaining > 0 ? `展开剩余 ${remaining} 条回复 ⌄` : '展开回复 ⌄'}</Button>}
        {expanded && <Button type="text" onClick={() => setExpanded(false)}>收起回复</Button>}
      </Space>
      {expanded && <PaginationControls page={page} more={replies.data?.page?.has_more} busy={replies.isFetching}
        change={setPage} subject="回复" />}
    </div>
  </section>
}
