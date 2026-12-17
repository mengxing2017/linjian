import { textExcerpt } from '@linjian/emoji-data'
import { EmojiText } from '../../shared/emoji/emoji-text'
import { useState } from 'react'
import { Button, Dropdown, Tag } from 'antd'
import { DislikeOutlined, HeartFilled, HeartOutlined, MoreOutlined } from '@ant-design/icons'
import { isPersonallyHidden, type Comment, type CommentListItem } from './api'
import { formatContentDate } from '../../shared/content-date'
import { AuthorAvatar } from './author-avatar'
import { HiddenContent, type ContentPreferences } from './content-preferences'

export function commentExcerpt(content: string) {
  const cleaned = [...content].map(character => {
    const code = character.codePointAt(0)!
    return code < 32 || (code >= 127 && code <= 159) ? ' ' : character
  }).join('').replace(/\s+/g, ' ').trim()
  return [...cleaned].length > 80 ? textExcerpt(cleaned, 79) : cleaned
}

export interface CommentLikeActions {
  state: (item: Comment) => Pick<Comment, 'liked' | 'like_count'>
  busy: (id: string) => boolean
  toggle: (item: Comment) => Promise<void>
}

export function CommentCard({ item, userId, busy, highlight, anchorPrefix = 'web-comment-', onReply, onDelete, onContext, preferences, likes }: {
  item: CommentListItem
  userId: string
  busy: boolean
  highlight?: string
  anchorPrefix?: string
  onReply: (item: Comment) => void
  onDelete: (item: Comment) => void
  onContext: (id: string) => void
  preferences?: ContentPreferences
  likes: CommentLikeActions
}) {
  const [quoteOpen, setQuoteOpen] = useState(false)
  if (isPersonallyHidden(item) || preferences?.hidden('comment', item.id)) return <article id={`${anchorPrefix}${item.id}`} className="community-comment">
    <AuthorAvatar school={item.school_id} userId={userId} authorId={item.author_id} source={item.author_avatar_url} version={item.author_avatar_version} size={item.parent_id ? 24 : 36} />
    <div className="community-comment-main"><span className="community-comment-author">{item.author_name || '校园成员'}</span>
      {preferences ? <HiddenContent type="comment" id={item.id} preferences={preferences} /> : <p role="status">该评论已被你屏蔽</p>}
    </div>
  </article>
  const reference = item.reply_context
  const locallyHidden = reference && 'id' in reference && preferences?.hidden('comment', reference.id)
  const personallyHidden = locallyHidden || reference?.state === 'personally_hidden'
  const available = !personallyHidden && reference?.state === 'available' && reference.account_state !== 'cancelled'
  const canReply = item.audit_status === 'approved' && item.visibility === 'visible' && !item.deleted && item.account_state !== 'cancelled'
  const like = likes.state(item)
  return <article id={`${anchorPrefix}${item.id}`} className={`community-comment${highlight === item.id ? ' community-comment-highlight' : ''}`} tabIndex={highlight === item.id ? -1 : undefined}>
    <AuthorAvatar school={item.school_id} userId={userId} authorId={item.account_state === 'cancelled' ? null : item.author_id} source={item.author_avatar_url} version={item.author_avatar_version} size={item.parent_id ? 24 : 36} />
    <div className="community-comment-main">
      <div className="community-comment-heading">
        <span className="community-comment-author">{item.author_name || '校园成员'}</span>
        {item.parent_id && (available ? <button className="community-reply-target" aria-label={`回复 ${reference.author_name}，查看引用`} onClick={() => setQuoteOpen(value => !value)}>
          <span aria-hidden="true">▸ </span><span>{reference.author_name}</span>
        </button> : <span className="community-comment-meta">{personallyHidden ? '▸ 回复对象已被你屏蔽' : reference ? '▸ 回复的评论已不可用' : '▸ 回复上下文暂不可用'}</span>)}
        <Dropdown trigger={['click']} menu={{ items: [
          { key: 'context', label: '查看对话', onClick: () => onContext(item.id) },
          ...(item.author_id === userId ? [{ key: 'delete', label: '删除', danger: true, onClick: () => onDelete(item) }] : []),
          ...(item.author_id !== userId && preferences ? [{ key: 'dislike', label: '屏蔽这条评论（仅对你生效）', icon: <DislikeOutlined />, disabled: preferences.busy('comment', item.id), onClick: () => void preferences.set('comment', item.id, true) }] : []),
        ] }}><Button type="text" className="community-comment-more" aria-label="评论更多操作" disabled={busy} icon={<MoreOutlined />} /></Dropdown>
      </div>
      <p className="community-comment-body"><EmojiText text={item.content} segments={item.content_segments} /></p>
      {quoteOpen && available && <blockquote className="community-comment-reference">
        <EmojiText prefix={`${reference.author_name}：`} text={reference.excerpt} segments={reference.excerpt_segments} />
        <Button type="link" disabled={busy} onClick={() => onContext(reference.id)}>查看原评论</Button>
      </blockquote>}
      {item.audit_status !== 'approved' && <Tag>{item.audit_status === 'pending' ? '待审核' : '未通过审核'}</Tag>}
      <div className="community-comment-actions">
        <time className="community-comment-meta" dateTime={item.created_at}>{formatContentDate(item.created_at)}</time>
        {canReply && <Button type="text" disabled={busy} onClick={() => onReply(item)}>回复</Button>}
        {canReply && like.like_count !== undefined && <Button type="text" danger={like.liked}
          icon={like.liked ? <HeartFilled /> : <HeartOutlined />} aria-pressed={like.liked}
          aria-label={like.liked ? '取消评论点赞' : '点赞评论'} disabled={busy || !item.can_like || likes.busy(item.id)}
          onClick={() => void likes.toggle(item)}>{like.like_count}</Button>}
        {personallyHidden && reference && 'id' in reference && preferences && <Button type="text" disabled={preferences.busy('comment', reference.id)} onClick={() => void preferences.set('comment', reference.id, false)}>取消屏蔽原评论</Button>}
      </div>
      {preferences?.failure('comment', item.id) && <p role="alert">{preferences.failure('comment', item.id)}<Button onClick={() => void preferences.set('comment', item.id, true)}>重试屏蔽</Button></p>}
    </div>
  </article>
}
