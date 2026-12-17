import { EmojiText } from '../../shared/emoji/emoji-text'
import { EmojiTextarea } from '../../shared/emoji/emoji-textarea'
import { useContentDateRefresh } from '../../shared/content-date'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Form, Modal, type FormInstance } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { Field } from '../../shared/field'
import { PaginationControls } from '../../shared/pagination-controls'
import { workspace, communityApi, isContentHidden, isPersonallyHidden, type Comment, type CommentThread, type User } from './api'
import type { CommunityAction } from './actions'
import { notifySuccess } from '../../shared/notify'
import { useOperationScope } from '../../shared/use-operation-scope'
import { CommentThreadView } from './comment-thread'
import { commentExcerpt } from './comment-card'
import type { CommentLikeActions } from './comment-card'
import { HiddenContent, useContentPreferences } from './content-preferences'
import './post-comments.css'

export function PostComments(props: Parameters<typeof ScopedPostComments>[0]) {
  useContentDateRefresh()
  return <ScopedPostComments key={`${props.school}:${props.postId}:${props.user.id}`} {...props} />
}

function ScopedPostComments({ form: commentForm, school: s, postId, user, threads, busy, fetching, page,
  more, onPage, run, error, readOnly = false, onRetry, targetCommentId = '', refreshVersion = 0 }: {
  readOnly?: boolean
  school: string
  postId: string
  user: User
  threads: CommentThread[]
  form: FormInstance
  busy: boolean
  fetching: boolean
  page: number
  more?: boolean
  onPage: (page: number) => void
  run: CommunityAction
  error?: string
  onRetry?: () => void
  targetCommentId?: string
  refreshVersion?: number
}) {
  const capture = useOperationScope(`${s}:${postId}:${user.id}`)
  const captureLike = useOperationScope(`${s}:${postId}:${user.id}:${refreshVersion}`)
  const preferences = useContentPreferences(s, user.id)
  const [likeStates, setLikeStates] = useState<Record<string, { version: number; liked: boolean; like_count: number }>>({})
  const pendingLikes = useRef(new Set<string>())
  const [likePending, setLikePending] = useState<string[]>([])
  const [likeError, setLikeError] = useState('')
  const likes: CommentLikeActions = {
    state: item => {
      const state = likeStates[item.id]
      return item.like_count !== undefined && state?.version === refreshVersion ? state : item
    },
    busy: id => likePending.includes(id),
    toggle: async item => {
      if (busy || readOnly || !item.can_like || pendingLikes.current.has(item.id)) return
      const active = capture(), sameList = captureLike()
      pendingLikes.current.add(item.id)
      setLikePending([...pendingLikes.current])
      setLikeError('')
      try {
        const state = await communityApi.setCommentLike(s, postId, item.id, !likes.state(item).liked)
        if (active() && sameList()) setLikeStates(previous => ({ ...previous, [item.id]: { ...state, version: refreshVersion } }))
      } catch {
        if (active() && sameList()) setLikeError('评论点赞操作失败，请重试')
      } finally {
        pendingLikes.current.delete(item.id)
        if (active()) setLikePending([...pendingLikes.current])
      }
    },
  }
  const [parentId, setParentId] = useState('')
  const [targetSuspended, setTargetSuspended] = useState(false)
  const [replyDraft, setReplyDraft] = useState('')
  const [sending, setSending] = useState(false)
  const pending = useRef(false)
  const [contextTarget, setContextTarget] = useState(targetCommentId)
  useEffect(() => { setContextTarget(targetCommentId) }, [targetCommentId])
  const context = useQuery({
    queryKey: ['business', s, 'comment-context', postId, user.id, contextTarget],
    queryFn: () => communityApi.commentContext(s, postId, contextTarget),
    enabled: !!contextTarget,
    gcTime: 0,
  })
  const replyTarget = useQuery({
    queryKey: ['business', s, 'reply-target-context', postId, user.id, parentId],
    queryFn: () => communityApi.commentContext(s, postId, parentId),
    enabled: !!parentId,
    gcTime: 0,
    staleTime: 0,
  })
  const refetchReplyTarget = replyTarget.refetch
  useEffect(() => {
    if (!parentId) return
    let active = true
    let epoch = 0
    const suspend = () => { epoch++; setTargetSuspended(true) }
    const resume = () => {
      suspend()
      if (document.visibilityState === 'hidden') return
      const turn = epoch
      void refetchReplyTarget().finally(() => {
        if (active && turn === epoch && document.visibilityState !== 'hidden') setTargetSuspended(false)
      })
    }
    window.addEventListener('blur', suspend)
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      active = false
      window.removeEventListener('blur', suspend)
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [parentId, refetchReplyTarget])
  const target = replyTarget.data?.root?.id === parentId ? replyTarget.data.root
    : replyTarget.data?.replies.find(item => item.id === parentId)
  const validatingTarget = targetSuspended || replyTarget.isFetching || replyTarget.isPending
  const targetFailure = replyTarget.error
  const temporaryTargetFailure = !!targetFailure && !isContentHidden(targetFailure) && (!('status' in targetFailure) || targetFailure.status !== 404)
  const validTarget = target && !isPersonallyHidden(target) && !preferences.hidden('comment', parentId) && !validatingTarget && !replyTarget.error && target.audit_status === 'approved'
    && target.visibility === 'visible' && !target.deleted && target.account_state !== 'cancelled' ? target : undefined
  useEffect(() => {
    if (!context.data) return
    const element = document.getElementById(`web-context-comment-${context.data.target_id}`)
    element?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    element?.focus({ preventScroll: true })
  }, [context.data])
  async function comment(content: string, reply?: Comment) {
    if (pending.current || busy || !content.trim()) return
    if (Array.from(content.trim()).length > 2000) throw new Error('评论最多 2000 字')
    const active = capture()
    pending.current = true
    setSending(true)
    try {
      const result = await workspace.mutate(s, `posts/${postId}/comments`, {
        content: content.trim(), ...(reply ? { parent_id: reply.id } : {}),
      })
      if (!active()) return
      notifySuccess(result.audit_status === 'approved' ? '评论已发布' : result.audit_status === 'pending' ? '评论已提交，等待审核' : '评论已提交')
      if (reply) { setReplyDraft(''); setParentId('') }
      else commentForm.resetFields()
    } catch (cause) {
      if (active() && reply && cause && typeof cause === 'object' && 'status' in cause && cause.status === 404)
        throw new Error('原评论或帖子已不可用，请重新选择回复对象，草稿已保留')
      throw cause
    } finally {
      pending.current = false
      if (active()) setSending(false)
    }
  }
  const disabled = busy || sending || readOnly
  const remove = (item: Comment) => {
    void run(() => workspace.mutate(s, `comments/${item.id}`, { revision: item.revision }, 'DELETE'))
  }
  const openReply = (item: Comment) => {
    if (!disabled) { setTargetSuspended(false); setParentId(item.id) }
  }
  const openContext = (id: string) => { if (!disabled) setContextTarget(id) }
  const contextData = context.data
  return <section>
    <h2>评论</h2>
    <Form form={commentForm} layout="vertical" className="business-form" disabled={disabled}
      onFinish={({ content }: { content: string }) => run(() => comment(content), { refreshFailure: '评论已提交，列表刷新失败，请刷新查看' })}>
      <Field name="content" required label="评论内容"><EmojiTextarea school={s} limit={2000} disabled={disabled} /></Field>
      <div className="form-actions form-actions-sticky">
        {error && <Alert type="error" title={error} action={onRetry ? <Button disabled={disabled || fetching} onClick={onRetry}>刷新评论</Button> : undefined} />}
        <Button type="primary" htmlType="submit" loading={disabled}>提交评论</Button>
      </div>
    </Form>
    {likeError && <Alert type="error" title={likeError} />}
    {contextTarget && <section aria-label="定位的评论对话">
      <h3>查看对话</h3>
      <Button onClick={() => setContextTarget('')}>关闭对话</Button>
      {context.isFetching && <p role="status">正在定位评论…</p>}
      {context.error && isContentHidden(context.error) && <HiddenContent type={context.error.targetType} id={context.error.targetId} preferences={preferences} />}
      {context.error && !isContentHidden(context.error) && <Alert type="error" title={`评论暂不可用：${context.error.message}`} action={<Button onClick={() => void context.refetch()}>重试定位</Button>} />}
      {contextData && <CommentThreadView key={`${s}:${postId}:${user.id}:context:${contextData.target_id}:${context.dataUpdatedAt}`}
        school={s} postId={postId} userId={user.id} busy={disabled} context={contextData}
        thread={{ id: contextData.root_id, school_id: s, post_id: postId, root: contextData.root, root_state: contextData.root_state, has_more_replies: contextData.has_more_replies, replies: contextData.replies, reply_count: contextData.reply_count }}
        onReply={openReply} onDelete={remove} onContext={openContext} preferences={preferences} likes={likes} />}
    </section>}
    {!fetching && !threads.length && <p>还没有评论，来说两句</p>}
    {threads.map(thread => <CommentThreadView key={`${s}:${postId}:${user.id}:${thread.id}:${refreshVersion}`}
      thread={thread} school={s} postId={postId} userId={user.id} busy={disabled}
      onReply={openReply} onDelete={remove} onContext={openContext} preferences={preferences} likes={likes} />)}
    <PaginationControls page={page} more={more} busy={fetching} change={onPage} subject="评论" />
    <Modal title={validTarget ? `回复 ${validTarget.author_name || '校园成员'}` : '回复评论'} open={!!parentId}
      okText="发送回复" cancelText="取消回复" confirmLoading={sending}
      okButtonProps={{ disabled: disabled || !replyDraft.trim() || Array.from(replyDraft.trim()).length > 2000 || !validTarget }} cancelButtonProps={{ disabled: sending }}
      closable={!sending} mask={{ closable: !sending }}
      onCancel={() => { if (!sending) setParentId('') }}
      onOk={() => { if (validTarget) void run(() => comment(replyDraft, validTarget), { refreshFailure: '评论已提交，列表刷新失败，请刷新查看' }) }}>
      {validTarget ? <blockquote className="community-comment-reference"><EmojiText prefix={`${validTarget.author_name}：`} text={commentExcerpt(validTarget.content)} segments={validTarget.quote_segments ?? validTarget.content_segments} /></blockquote>
        : <p role="status">{validatingTarget ? '正在核对回复对象…' : preferences.hidden('comment', parentId) || isContentHidden(replyTarget.error)
          ? '回复对象已被你屏蔽，请取消屏蔽或重新选择，草稿已保留' : temporaryTargetFailure
          ? '回复对象暂无法核对，请重试，草稿已保留'
          : '原评论已不可用，请重新选择回复对象，草稿已保留'}</p>}
      {parentId && !validatingTarget && !validTarget && <Button onClick={() => void refetchReplyTarget()}>重新核对回复对象</Button>}
      {error && <Alert type="error" title={error} />}
      <EmojiTextarea school={s} limit={2000} aria-label="回复内容" value={replyDraft} onChange={setReplyDraft} disabled={disabled} />
    </Modal>
  </section>
}
