import { Button, Space, Tag } from 'antd'
import type { Comment } from './api'

export function commentExcerpt(content: string) {
  const cleaned = [...content].map(character => {
    const code = character.codePointAt(0)!
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : character
  }).join('').replace(/\s+/g, ' ').trim()
  const characters = [...cleaned]
  return characters.length > 80 ? `${characters.slice(0, 79).join('')}…` : cleaned
}

export function CommentCard({ item, userId, busy, highlight, anchorPrefix = 'web-comment-', onReply, onDelete, onContext }: {
  item: Comment
  userId: string
  busy: boolean
  highlight?: string
  anchorPrefix?: string
  onReply: (item: Comment) => void
  onDelete: (item: Comment) => void
  onContext: (id: string) => void
}) {
  const reference = item.reply_context
  const available = reference?.state === 'available' && reference.account_state !== 'cancelled'
  const canReply = item.audit_status === 'approved' && item.visibility === 'visible' && !item.deleted && item.account_state !== 'cancelled'
  return <article id={`${anchorPrefix}${item.id}`} className={`community-comment${highlight === item.id ? ' community-comment-highlight' : ''}`} tabIndex={highlight === item.id ? -1 : undefined}>
    <p className="community-comment-author">{item.author_name || '校园成员'}{item.parent_id && (available ? ` 回复 ${reference.author_name}` : reference ? ' · 回复的评论已不可用' : ' · 回复上下文暂不可用')}</p>
    <p className="community-comment-body">{item.content}</p>
    {item.parent_id && <blockquote className="community-comment-reference">
      {available ? <>{reference.author_name}：{reference.excerpt}</> : reference ? '回复的评论已不可用' : '回复上下文暂不可用'}
    </blockquote>}
    {item.audit_status !== 'approved' && <Tag>{item.audit_status === 'pending' ? '待审核' : '未通过审核'}</Tag>}
    <Space wrap>
      {canReply && <Button disabled={busy} onClick={() => onReply(item)}>回复</Button>}
      <Button disabled={busy} onClick={() => onContext(item.id)}>查看对话</Button>
      {available && <Button disabled={busy} onClick={() => onContext(reference.id)}>查看原评论</Button>}
      {item.author_id === userId && <Button disabled={busy} onClick={() => onDelete(item)}>删除</Button>}
    </Space>
  </article>
}
