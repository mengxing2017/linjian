import { expect, it, vi } from 'vitest'
import { ContentHiddenError } from '../src/features/community/api/contract'
import { createPostDetail } from '../src/pages/index/features/community/use-post-detail'
import type { CommunityPost, Comment, PostInteractionState } from '../src/features/community/api'
import { invalidatePreference, markPostHidden } from '../src/features/community/post-invalidations'

const school = '40000000-0000-0000-0000-000000000001'
const id = '40000000-0000-0000-0000-000000000002'
const snapshot: PostInteractionState = { id, school_id: school, audit_status: 'approved', visibility: 'visible', like_count: 2, comment_count: 1, liked: false, collected: false, author_followed: false, can_interact: true, can_share: true }
const post: CommunityPost = { id, school_id: school, author_id: 'author', author_name: '作者', title: '帖子', display_label: '帖子', content: '正文', images: [], image_items: [], image_asset_ids: [], tags: [], audit_status: 'approved', visibility: 'visible', revision: 1, display_published_at: '2026-11-21T00:00:00Z', published_at_text: '2026-11-21 08:00', like_count: 2, comment_count: 1 }
function comment(id = 'comment'): Comment {
  return { id, school_id: school, post_id: post.id, author_id: 'author', author_name: '作者', content: '评论', audit_status: 'approved', visibility: 'visible', deleted: false, parent_id: null, revision: 1, created_at: '2026-11-21T00:00:00Z' }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function setup(beforePublicAction?: () => Promise<boolean>) {
  let key = 'account:school:post'
  const api = {
    setContentPreference: vi.fn().mockResolvedValue(undefined), contentPreference: vi.fn().mockResolvedValue({ disliked: true }),
    setCommentLike: vi.fn(),
    post: vi.fn().mockResolvedValue(post), interactionState: vi.fn().mockResolvedValue(snapshot),
    comments: vi.fn().mockResolvedValue({ items: [comment()], page: { number: 1, size: 20, has_more: true } }),
    react: vi.fn().mockResolvedValue(null), follow: vi.fn().mockResolvedValue(null),
    comment: vi.fn().mockResolvedValue({ ...comment('new'), audit_status: 'pending' }), deleteComment: vi.fn().mockResolvedValue(null),
  }
  const threadedApi = {
    ...api,
    commentThreads: vi.fn().mockImplementation(async (s: string, p: string, page?: number) => {
      const result = await api.comments(s, p, ...(page === undefined ? [] : [page]))
      return { ...result, items: result.items.map((root: Comment) => ({ id: root.id, school_id: school, post_id: id, root, reply_count: 0, replies: [] })) }
    }),
    commentReplies: vi.fn().mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } }),
    commentContext: vi.fn().mockImplementation(async (_s: string, _p: string, target: string) => ({ id: target, school_id: school, post_id: id, root_id: target, target_id: target, root: comment(target), reply_count: 0, replies: [], page: { number: 1, size: 30, has_more: false } })),
  }
  const invalidate = vi.fn(), notify = vi.fn(), confirm = vi.fn().mockResolvedValue(true)
  const detail = createPostDetail({ api: threadedApi, school: () => school, id: () => id, user: () => 'author', key: () => key, invalidate, notify, confirm, confirmCommentDeletion: confirm, beforePublicAction, failure: cause => cause instanceof Error ? cause.message : '失败' })
  detail.show()
  return { api, threadedApi, detail, invalidate, notify, confirm, changeScope: () => { key = 'another'; detail.reset() } }
}

it('renders the original post and public discussion when the author has cancelled', async () => {
  const { api, detail } = setup()
  const author = { author_id: null, author_name: '账号已注销', account_state: 'cancelled' }
  api.post.mockResolvedValue({ ...post, ...author, content: '公开帖子原文' })
  api.comments.mockResolvedValue({ items: [{ ...comment(), ...author, content: '公开评论原文' }] })
  await detail.load()
  expect(detail.error.value).toBe('')
  expect(detail.post.value).toMatchObject({ ...author, content: '公开帖子原文' })
  expect(detail.threads.value[0].root).toMatchObject({ ...author, content: '公开评论原文' })
})

it('applies confirmed comment likes in place and ignores writes from the previous scope', async () => {
  const { api, detail, changeScope } = setup()
  await detail.load()
  const item = { ...comment(), can_like: true, liked: false, like_count: 0 }
  const state = { id: item.id, school_id: school, post_id: id, liked: true, like_count: 1 }
  const add = deferred<typeof state>()
  api.setCommentLike.mockReturnValueOnce(add.promise)
  const pending = detail.toggleCommentLike(item)
  await detail.toggleCommentLike(item)
  expect(api.setCommentLike).toHaveBeenCalledExactlyOnceWith(school, id, item.id, true)
  add.resolve(state)
  await pending
  expect(detail.commentWithLike(item)).toMatchObject({ liked: true, like_count: 1 })
  const remove = deferred<typeof state>()
  api.setCommentLike.mockReturnValueOnce(remove.promise)
  const stale = detail.toggleCommentLike(item)
  expect(api.setCommentLike).toHaveBeenLastCalledWith(school, id, item.id, false)
  changeScope()
  remove.resolve({ ...state, liked: false, like_count: 4 })
  await stale
  expect(detail.commentWithLike(item)).toBe(item)
  expect(detail.commentLikePending.value.size).toBe(0)
})
it('likes a comment with no projected state and applies the confirmed count', async () => {
  const { api, detail, notify } = setup()
  await detail.load()
  const item = comment()
  const state = { id: item.id, school_id: school, post_id: id, liked: true, like_count: 3 }
  api.setCommentLike.mockRejectedValueOnce(new Error('请求失败'))
    .mockResolvedValueOnce(state)
    .mockResolvedValueOnce({ ...state, liked: false, like_count: 2 })

  await detail.toggleCommentLike(item)
  expect(notify).toHaveBeenCalledWith('请求失败')
  expect(detail.commentWithLike(item)).toBe(item)
  await detail.toggleCommentLike(item)
  expect(detail.commentWithLike(item)).toMatchObject({ liked: true, like_count: 3 })
  await detail.toggleCommentLike(item)
  expect(detail.commentWithLike(item)).toMatchObject({ liked: false, like_count: 2 })
  await detail.toggleCommentLike({ ...item, can_like: false })
  expect(api.setCommentLike.mock.calls).toEqual([
    [school, id, item.id, true],
    [school, id, item.id, true],
    [school, id, item.id, false],
  ])
})

it('gates new public actions without losing reply drafts or blocking private collection', async () => {
  const gate = vi.fn().mockResolvedValue(false)
  const { detail, api } = setup(gate)
  await detail.load()
  detail.content.value = '保留评论草稿'
  detail.reply(comment())
  await detail.comment()
  await detail.react('like')
  expect(api.comment).not.toHaveBeenCalled()
  expect(api.react).not.toHaveBeenCalled()
  expect(detail.content.value).toBe('保留评论草稿')
  expect(detail.parent.value?.id).toBe('comment')
  await detail.react('collect')
  expect(api.react).toHaveBeenCalledWith(school, id, 'collect', true)
  expect(gate).toHaveBeenCalledTimes(2)
})
it('clears loaded post, comment and share state when an administrator hides the post', async () => {
  const { detail, api } = setup()
  await detail.load()
  expect(detail.canShare.value).toBe(true)
  api.post.mockRejectedValueOnce(Object.assign(new Error('记录不存在'), { status: 404, code: 'post_admin_hidden' }))
  await detail.resume()
  expect(detail.error.value).toBe('该帖子已隐藏')
  expect(detail.post.value).toBeUndefined()
  expect(detail.threads.value).toEqual([])
  expect(detail.canShare.value).toBe(false)
})
it('preserves a missing author title rather than copying the display label into it', async () => {
  const { api, detail } = setup()
  api.post.mockResolvedValue({ ...post, title: '', display_label: '正文' })
  await detail.load()
  expect(detail.post.value?.title).toBe('')
  expect(detail.post.value?.display_label).toBe('正文')
  expect(detail.post.value?.content).toBe('正文')
})
it('bounds comments to one three-page group while keeping earlier comments reachable', async () => {
  const { api, detail } = setup()
  await detail.load()
  api.comments.mockImplementation(async (_school, _post, page = 1) => ({ items: [comment(`page-${page}`)], page: { number: page, size: 20, has_more: true } }))
  await detail.next()
  await detail.next()
  expect(detail.comments.value).toHaveLength(3)
  await detail.next()
  expect(detail.comments.value.map(item => item.id)).toEqual(['page-4'])
  await detail.loadComments(1)
  expect(detail.page.value).toBe(1)
  expect(detail.comments.value.map(item => item.id)).toEqual(['page-1'])
})
it('refreshes only interaction state after likes, preserving drafts, replies and loaded comments', async () => {
  const { api, detail } = setup()
  await detail.load()
  detail.content.value = '未发送草稿'
  detail.reply(comment())
  api.comments.mockResolvedValueOnce({ items: [comment('second')], page: { number: 2, size: 20, has_more: false } })
  await detail.next()
  api.interactionState.mockResolvedValueOnce({ ...snapshot, liked: true, like_count: 3 })
  await detail.react('like')
  expect(api.react).toHaveBeenCalledWith(school, id, 'like', true)
  expect(api.post).toHaveBeenCalledOnce()
  expect(detail.post.value?.like_count).toBe(3)
  expect(detail.content.value).toBe('未发送草稿')
  expect(detail.parent.value?.id).toBe('comment')
  expect(detail.comments.value.map(item => item.id)).toEqual(['comment', 'second'])
  expect(detail.more.value).toBe(false)
})
it('does not increment counts for pending comments and resets pagination only after confirmed sends', async () => {
  const { api, detail, notify, invalidate } = setup()
  await detail.load()
  detail.content.value = ' 回复 '
  detail.reply(comment())
  await detail.comment()
  expect(api.comment).toHaveBeenCalledWith(school, id, '回复', 'comment')
  expect(detail.content.value).toBe('')
  expect(detail.parent.value).toBeUndefined()
  expect(detail.post.value?.comment_count).toBe(1)
  expect(notify).toHaveBeenCalledWith('已提交，等待审核')
  expect(invalidate).toHaveBeenCalledOnce()
  expect(api.comments).toHaveBeenLastCalledWith(school, id, 1)
  expect(api.post).toHaveBeenCalledOnce()
})
it('retains failed or ambiguous drafts and never automatically repeats comment creation', async () => {
  const { api, detail } = setup()
  await detail.load()
  detail.content.value = '保留草稿'
  detail.reply(comment())
  api.comment.mockRejectedValue(Object.assign(new Error('结果待确认'), { status: 0 }))
  await detail.comment()
  expect(api.comment).toHaveBeenCalledOnce()
  expect(detail.content.value).toBe('保留草稿')
  expect(detail.parent.value?.id).toBe('comment')
  expect(detail.error.value).toContain('待核对')
  expect(detail.commentUnconfirmed.value).toBe(true)
  await detail.comment()
  expect(api.comment).toHaveBeenCalledOnce()
})
it('distinguishes committed writes from a subsequent snapshot failure', async () => {
  const { api, detail, invalidate } = setup()
  await detail.load()
  detail.content.value = '已发布'
  api.interactionState.mockRejectedValue(new Error('同步不可用'))
  const result = await detail.comment()
  expect(result).toMatchObject({ id: 'new', audit_status: 'pending' })
  expect(detail.content.value).toBe('')
  expect(invalidate).toHaveBeenCalledOnce()
  expect(detail.error.value).toContain('操作已完成，状态同步失败')
  expect(detail.canShare.value).toBe(false)
})

it('does not turn an empty refresh into permission to repeat an uncertain comment', async () => {
  const { api, detail } = setup()
  await detail.load()
  detail.content.value = '可能已写入'
  api.comment.mockRejectedValueOnce(Object.assign(new Error('服务暂不可用'), { status: 503 }))
  expect(await detail.comment()).toBeUndefined()
  expect(detail.commentUnconfirmed.value).toBe(true)
  api.comments.mockResolvedValue({ items: [], page: { number: 1, size: 20, has_more: false } })
  await detail.load()
  await detail.comment()
  expect(detail.content.value).toBe('可能已写入')
  expect(api.comment).toHaveBeenCalledOnce()
})

it.each(['hide', 'draft', 'reply'])('discards a stale submission intent while phone verification is pending: %s', async action => {
  const verification = deferred<boolean>()
  const { api, detail } = setup(() => verification.promise)
  await detail.load()
  detail.content.value = '验证前草稿'
  const sending = detail.comment()
  if (action === 'hide') detail.hide()
  else if (action === 'draft') detail.content.value = '验证期间修改草稿'
  else detail.parent.value = { id: 'another', authorName: '另一位', excerpt: '另一条' }
  verification.resolve(true)
  await sending
  expect(api.comment).not.toHaveBeenCalled()
})

it('preserves a revised draft even when its final text equals the submitted snapshot', async () => {
  const { api, detail } = setup()
  await detail.load()
  const pending = deferred<Comment>()
  api.comment.mockReturnValueOnce(pending.promise)
  detail.content.value = '相同的正文'
  const sending = detail.comment()
  detail.content.value = '新输入'
  detail.content.value = '相同的正文'
  pending.resolve(comment('sent'))
  await sending
  expect(detail.content.value).toBe('相同的正文')
})

it('retains a hidden page draft without allowing a second send after a late success', async () => {
  const { api, detail } = setup()
  await detail.load()
  const pending = deferred<Comment>()
  api.comment.mockReturnValueOnce(pending.promise)
  detail.content.value = '切走前正文'
  const sending = detail.comment()
  detail.hide()
  pending.resolve(comment('sent'))
  await sending
  expect(detail.content.value).toBe('切走前正文')
  expect(detail.commentUnconfirmed.value).toBe(true)
  detail.show(); await detail.resume(); await detail.comment()
  expect(api.comment).toHaveBeenCalledOnce()
})

it('keeps an unavailable reply target invalid rather than silently posting to the root', async () => {
  const { api, detail } = setup()
  await detail.load()
  detail.reply(comment())
  detail.content.value = '回复草稿'
  api.comment.mockRejectedValueOnce(Object.assign(new Error('回复已删除'), { status: 404 }))
  await detail.comment()
  expect(detail.replyValid.value).toBe(false)
  expect(detail.parent.value?.id).toBe('comment')
  await detail.comment()
  expect(api.comment).toHaveBeenCalledOnce()
  expect(detail.content.value).toBe('回复草稿')
})
it('blocks duplicate sends and does not erase a newer draft after completion', async () => {
  const { api, detail } = setup()
  await detail.load()
  const pending = deferred<Comment>()
  api.comment.mockReturnValue(pending.promise)
  detail.content.value = '原草稿'
  const sending = detail.comment()
  await detail.comment()
  detail.content.value = '新的草稿'
  pending.resolve(comment('sent'))
  await sending
  expect(api.comment).toHaveBeenCalledOnce()
  expect(detail.content.value).toBe('新的草稿')
})
it('discards an old pagination response when a successful comment resets the first page', async () => {
  const { api, detail } = setup()
  await detail.load()
  const pending = deferred<{ items: Comment[]; page: { number: number; size: number; has_more: boolean } }>()
  api.comments.mockReturnValueOnce(pending.promise)
  const next = detail.next()
  detail.content.value = '新评论'
  await detail.comment()
  pending.resolve({ items: [comment('stale-page')], page: { number: 2, size: 20, has_more: false } })
  await next
  expect(detail.comments.value.map(item => item.id)).toEqual(['comment'])
  expect(detail.more.value).toBe(true)
})
it('does not apply a former account response or clear a new account draft', async () => {
  const { api, detail, changeScope, notify, invalidate } = setup()
  await detail.load()
  const pending = deferred<Comment>()
  api.comment.mockReturnValueOnce(pending.promise)
  detail.content.value = '旧账号'
  const sending = detail.comment()
  changeScope()
  detail.content.value = '新账号'
  pending.resolve(comment())
  await sending
  expect(detail.content.value).toBe('新账号')
  expect(notify).not.toHaveBeenCalled()
  expect(invalidate).not.toHaveBeenCalled()
  expect(detail.post.value).toBeUndefined()
})
it('never restores sharing while hidden or after disposal, even when a write finishes', async () => {
  const { api, detail } = setup()
  await detail.load()
  const pending = deferred<null>()
  api.react.mockReturnValueOnce(pending.promise)
  const liking = detail.react('like')
  detail.hide()
  pending.resolve(null)
  await liking
  expect(detail.canShare.value).toBe(false)
  detail.show()
  await detail.resume()
  expect(detail.canShare.value).toBe(true)
  detail.dispose()
  await detail.resume()
  expect(detail.canShare.value).toBe(false)
})
it('rejects unusable reply targets and retains drafts on revision conflicts', async () => {
  const { api, detail } = setup()
  await detail.load()
  detail.reply({ ...comment(), visibility: 'hidden' })
  expect(detail.parent.value).toBeUndefined()
  detail.content.value = '草稿'
  api.deleteComment.mockRejectedValue(Object.assign(new Error('版本冲突'), { status: 409 }))
  await detail.removeComment(comment())
  expect(detail.content.value).toBe('草稿')
  expect(detail.error.value).toContain('版本冲突')
  expect(api.comments).toHaveBeenLastCalledWith(school, id, 1)
})
it('uses server capabilities rather than local publication state to enable interactions', async () => {
  const { api, detail } = setup()
  api.interactionState.mockResolvedValue({ ...snapshot, can_interact: false, can_share: false })
  await detail.load()
  expect(detail.canInteract.value).toBe(false)
  expect(detail.canShare.value).toBe(false)
  await detail.react('like')
  expect(api.react).not.toHaveBeenCalled()
})
it('lets the author delete when public interactions are unavailable', async () => {
  const { api, detail, confirm } = setup()
  api.interactionState.mockResolvedValue({ ...snapshot, can_interact: false })
  await detail.load()
  await detail.removeComment({ ...comment(), author_id: 'other' })
  expect(confirm).not.toHaveBeenCalled()
  const confirmation = deferred<boolean>()
  confirm.mockReturnValueOnce(confirmation.promise)
  const pending = detail.removeComment(comment())
  await detail.removeComment(comment())
  expect(confirm).toHaveBeenCalledTimes(1)
  api.comments.mockResolvedValueOnce({ items: [], page: { number: 1, size: 20, has_more: false } })
  confirmation.resolve(true)
  await pending
  expect(api.deleteComment).toHaveBeenCalledExactlyOnceWith(school, comment())
  expect(detail.comments.value).toEqual([])
})
it('coalesces initial loads and permits correction after a rejected comment without reloading the post', async () => {
  const { api, detail } = setup()
  await Promise.all([detail.load(), detail.load()])
  expect(api.post).toHaveBeenCalledOnce()
  detail.content.value = '需修改的评论'
  api.comment.mockRejectedValueOnce(Object.assign(new Error('内容包含禁止发布的词语'), { status: 400 }))
  await detail.comment()
  expect(detail.content.value).toBe('需修改的评论')
  expect(detail.canInteract.value).toBe(true)
  detail.content.value = '修改后的评论'
  await detail.comment()
  expect(api.comment).toHaveBeenCalledTimes(2)
  expect(api.post).toHaveBeenCalledOnce()
})
it('does not allow an older resume snapshot to overwrite the newest one', async () => {
  const { api, detail } = setup()
  await detail.load()
  const old = deferred<PostInteractionState>()
  api.interactionState.mockReturnValueOnce(old.promise)
  const resuming = detail.resume()
  api.interactionState.mockResolvedValueOnce({ ...snapshot, like_count: 4, liked: true })
  await detail.resume()
  old.resolve({ ...snapshot, like_count: 1 })
  await resuming
  expect(detail.interaction.value?.like_count).toBe(4)
  expect(detail.interaction.value?.liked).toBe(true)
})
it('does not restore comments from a parallel read after the parent becomes hidden', async () => {
  const { api, detail } = setup()
  await detail.load()
  detail.content.value = '草稿'
  api.interactionState.mockResolvedValueOnce({ ...snapshot, visibility: 'hidden', can_interact: false, can_share: false })
  await detail.comment()
  expect(detail.comments.value).toEqual([])
  expect(detail.canShare.value).toBe(false)
  expect(detail.more.value).toBe(false)
})

it.each([
  { audit_status: 'pending' as const, visibility: 'visible' as const },
  { audit_status: 'approved' as const, visibility: 'hidden' as const },
])('keeps an authorized own post readable without requesting public threads for $audit_status/$visibility', async state => {
  const { api, threadedApi, detail } = setup()
  api.post.mockResolvedValue({ ...post, ...state })
  api.interactionState.mockResolvedValue({ ...snapshot, ...state, can_interact: false, can_share: false })
  await detail.load()
  expect(detail.post.value?.id).toBe(id)
  expect(detail.post.value?.content).toBe('正文')
  expect(detail.post.value?.audit_status).toBe(state.audit_status)
  expect(detail.post.value?.visibility).toBe(state.visibility)
  expect(threadedApi.commentThreads).not.toHaveBeenCalled()
  expect(detail.comments.value).toEqual([])
  expect(detail.threads.value).toEqual([])
  expect(detail.canInteract.value).toBe(false)
  expect(detail.canShare.value).toBe(false)
  expect(detail.error.value).toBe('')
  await detail.resume()
  expect(detail.post.value?.id).toBe(id)
  expect(threadedApi.commentThreads).not.toHaveBeenCalled()
  expect(detail.error.value).toBe('')
})

it('still rejects a genuine public thread read failure instead of treating it as an empty list', async () => {
  const { threadedApi, detail } = setup()
  threadedApi.commentThreads.mockRejectedValueOnce(Object.assign(new Error('帖子已不可用'), { status: 404 }))
  await detail.load()
  expect(detail.post.value).toBeUndefined()
  expect(detail.error.value).toBe('帖子已不可用')
  expect(detail.canInteract.value).toBe(false)
})


it('cancels only the reply target while retaining the draft and freezes target during submission', async () => {
  const { api, detail } = setup()
  await detail.load()
  detail.content.value = '保留正文'
  detail.reply(comment('first'))
  expect(detail.parent.value?.excerpt).toBe('评论')
  detail.cancelReply()
  expect(detail.parent.value).toBeUndefined()
  expect(detail.content.value).toBe('保留正文')
  detail.reply(comment('second'))
  const pending = deferred<Comment>()
  api.comment.mockReturnValueOnce(pending.promise)
  const sending = detail.comment()
  detail.reply(comment('third'))
  detail.cancelReply()
  expect(detail.parent.value?.id).toBe('second')
  pending.resolve(comment('sent'))
  await sending
  expect(api.comment).toHaveBeenCalledWith(school, id, '保留正文', 'second')
})

it('refreshes visible quoted contexts on resume without retaining the old reply author snapshot', async () => {
  const { detail, threadedApi } = setup()
  await detail.load()
  detail.reply(comment())
  detail.content.value = '未发送'
  detail.hide()
  detail.show()
  await detail.resume()
  expect(threadedApi.commentThreads).toHaveBeenLastCalledWith(school, id, 1)
  expect(detail.parent.value?.id).toBe('comment')
  expect(detail.parent.value?.authorName).toBe('原评论')
  expect(detail.content.value).toBe('未发送')
})

it('replaces a hidden post with a recoverable state and reloads after cancellation', async () => {
  const { detail, api } = setup()
  await detail.load()
  detail.content.value = '未发送草稿'
  await detail.preference('post', id, true)
  expect(api.setContentPreference).toHaveBeenCalledWith(school, 'post', id, true)
  expect(detail.personallyHidden.value).toBe(true)
  expect(detail.post.value).toBeUndefined()
  expect(detail.threads.value).toEqual([])
  expect(detail.content.value).toBe('未发送草稿')
  await detail.preference('post', id, false)
  expect(detail.personallyHidden.value).toBe(false)
  expect(detail.post.value?.content).toBe('正文')
})
it('clears a cached original detail before any reads after disliking it on another page', async () => {
  const { detail } = setup()
  await detail.load()
  detail.content.value = '未发送草稿'
  detail.hide()
  markPostHidden('account:school:post', school, id, true)
  invalidatePreference()
  detail.show()
  expect(detail.personallyHidden.value).toBe(true)
  expect(detail.post.value).toBeUndefined()
  expect(detail.threads.value).toEqual([])
  expect(detail.content.value).toBe('未发送草稿')
  markPostHidden('account:school:post', school, id, false)
})

it('does not accept an older in-flight detail when returning after a dislike', async () => {
  const { api, detail } = setup()
  const pending = deferred<CommunityPost>()
  api.post.mockReturnValueOnce(pending.promise)
  const loading = detail.load()
  detail.hide()
  markPostHidden('account:school:post', school, id, true)
  invalidatePreference()
  detail.show()
  pending.resolve(post)
  await loading
  expect(detail.personallyHidden.value).toBe(true)
  expect(detail.post.value).toBeUndefined()
  expect(detail.loading.value).toBe(false)
  api.post.mockRejectedValueOnce(new ContentHiddenError(school, 'post', id))
  await detail.load()
  expect(detail.post.value).toBeUndefined()
  markPostHidden('account:school:post', school, id, false)
})

it('recognizes hidden direct reads and never keeps the old post text', async () => {
  const { detail, api } = setup()
  await detail.load()
  api.post.mockRejectedValueOnce(new ContentHiddenError(school, 'post', id))
  await detail.load()
  expect(detail.personallyHidden.value).toBe(true)
  expect(detail.post.value).toBeUndefined()
  expect(detail.error.value).toBe('')
})
it('retains the draft but requires another reply target after disliking the selected parent', async () => {
  const { detail, api } = setup()
  await detail.load()
  detail.reply(comment())
  detail.content.value = '草稿'
  api.comments.mockResolvedValueOnce({ items: [], page: { number: 1, size: 20, has_more: false } })
  await detail.preference('comment', 'comment', true)
  expect(detail.replyValid.value).toBe(false)
  await detail.comment()
  expect(api.comment).not.toHaveBeenCalled()
  expect(detail.content.value).toBe('草稿')
  expect(detail.error.value).toContain('重新选择')
})

it('redacts an uncertain comment and its editor quote, preserving the draft and original retry intent', async () => {
  const { detail, api, notify } = setup()
  await detail.load()
  detail.reply({ ...comment(), content: '不应继续显示的原评论' })
  detail.content.value = '保留草稿'
  api.setContentPreference.mockRejectedValueOnce({ status: 0 })
  api.contentPreference.mockRejectedValueOnce({ status: 503 })
  await detail.preference('comment', 'comment', true)
  expect(detail.threads.value[0].root).toMatchObject({ state: 'personally_hidden', author_name: '作者' })
  expect(detail.threads.value[0].root).not.toHaveProperty('content')
  expect(detail.parent.value?.excerpt).not.toContain('不应继续显示')
  expect(detail.replyValid.value).toBe(false)
  expect(detail.content.value).toBe('保留草稿')
  expect(detail.preferenceUnconfirmed.value).toEqual(['comment:comment'])
  await detail.restorePreference('comment', 'comment')
  expect(api.setContentPreference).toHaveBeenLastCalledWith(school, 'comment', 'comment', true)
  expect(notify).not.toHaveBeenCalled()
  detail.dispose()
})


it('reads historical comments but blocks all new interactions and sharing on author-only posts', async () => {
  const { detail, api } = setup()
  api.post.mockResolvedValue({ ...post, audience: 'author_only' })
  api.interactionState.mockResolvedValue({ ...snapshot, audience: 'author_only', can_interact: false, can_share: false })
  await detail.load()
  expect(detail.comments.value).toHaveLength(1)
  expect(detail.canInteract.value).toBe(false)
  expect(detail.canShare.value).toBe(false)
  await detail.react('like'); await detail.react('collect')
  detail.content.value = '不可新增'
  await detail.comment()
  expect(api.react).not.toHaveBeenCalled()
  expect(api.comment).not.toHaveBeenCalled()
  detail.dispose()
})
it('clears content, images, thread and sharing after a resumed read returns 404', async () => {
  const { detail, api } = setup()
  await detail.load()
  api.interactionState.mockRejectedValue({ status: 404 })
  await detail.resume()
  expect(detail.post.value).toBeUndefined()
  expect(detail.comments.value).toEqual([])
  expect(detail.canShare.value).toBe(false)
  detail.dispose()
})
it('keeps private historical threads readable after content enters review again', async () => {
  const { detail, api } = setup()
  api.post.mockResolvedValue({ ...post, audience: 'author_only', audit_status: 'pending' })
  api.interactionState.mockResolvedValue({ ...snapshot, audience: 'author_only', audit_status: 'pending', can_interact: false, can_share: false })
  await detail.load()
  expect(detail.comments.value).toHaveLength(1)
  expect(detail.canInteract.value).toBe(false)
  detail.dispose()
})
