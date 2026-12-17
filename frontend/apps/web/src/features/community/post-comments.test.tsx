import { useState } from 'react'
import { Form } from 'antd'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PostComments } from './post-comments'
import { workspace, communityApi, type Comment, type CommentThread, type User } from './api'

vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  workspace: { mutate: vi.fn() },
  communityApi: { authorAvatar: vi.fn(), commentReplies: vi.fn(), commentContext: vi.fn(), setContentPreference: vi.fn(), contentPreference: vi.fn(), setCommentLike: vi.fn() },
}))
afterEach(() => { cleanup(); vi.resetAllMocks() })
beforeEach(() => {
  vi.mocked(communityApi.commentReplies).mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } })
  vi.mocked(communityApi.commentContext).mockImplementation(async (school, post, target) => ({
    id: target, school_id: school, post_id: post, root_id: target, target_id: target,
    root: item(target), reply_count: 0, replies: [], page: { number: 1, size: 30, has_more: false },
  }))
})
function item(id = 'comment', extra: Partial<Comment> = {}): Comment {
  return { id, school_id: 's', post_id: 'post', author_id: 'other', author_name: '同学', content: '正文', audit_status: 'approved', visibility: 'visible', deleted: false, parent_id: null, revision: 1, created_at: '2026-12-03T00:00:00Z', ...extra }
}
const defaultThreads: CommentThread[] = [{ id: 'comment', school_id: 's', post_id: 'post', root: item(), reply_count: 0, replies: [] }]
function Host({ school = 's', threads = defaultThreads, target = '' }: { school?: string; threads?: CommentThread[]; target?: string }) {
  const [form] = Form.useForm()
  const [error, setError] = useState('')
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  return <QueryClientProvider client={client}><PostComments
    school={school} postId="post" user={{ id: 'u' } as User} threads={threads} form={form}
    busy={false} fetching={false} page={1} onPage={() => {}} error={error} targetCommentId={target}
    run={async action => { try { setError(''); await action() } catch (cause) { setError((cause as Error).message) } }}
  /></QueryClientProvider>
}

it('updates a reply like in place and preserves the confirmed count on failure', async () => {
  const reply = item('reply', { parent_id: 'comment', liked: false, like_count: 2, can_like: true })
  vi.mocked(communityApi.setCommentLike).mockResolvedValueOnce({ id: reply.id, school_id: 's', post_id: 'post', liked: true, like_count: 3 })
    .mockRejectedValueOnce(new Error('offline'))
  render(<Host threads={[{ ...defaultThreads[0], reply_count: 1, replies: [reply] }]} />)
  fireEvent.click(screen.getByRole('button', { name: '点赞评论' }))
  const liked = await screen.findByRole('button', { name: '取消评论点赞' })
  expect(liked.textContent).toContain('3')
  fireEvent.click(liked)
  await screen.findByText('评论点赞操作失败，请重试')
  expect(screen.getByRole('button', { name: '取消评论点赞' }).textContent).toContain('3')
  expect(vi.mocked(communityApi.setCommentLike).mock.calls).toEqual([['s', 'post', 'reply', true], ['s', 'post', 'reply', false]])
})

it('keeps pending-only replies expandable without inventing a public reply count', async () => {
  const pending = (id: string) => item(id, { parent_id: 'comment', author_id: 'u', audit_status: 'pending', content: `待审内容 ${id}` })
  vi.mocked(communityApi.commentReplies).mockResolvedValue({ items: [pending('p1'), pending('p2'), pending('p3')], page: { number: 1, size: 30, has_more: false } })
  render(<Host threads={[{ ...defaultThreads[0], reply_count: 0, has_more_replies: true, replies: [pending('p1'), pending('p2')] }]} />)
  fireEvent.click(screen.getByRole('button', { name: '展开回复 ⌄' }))
  await screen.findByText('待审内容 p3')
  expect(communityApi.commentReplies).toHaveBeenCalledWith('s', 'comment', 1)
})

it.each([
  ['approved', '评论已发布'], ['pending', '评论已提交，等待审核'], ['unknown', '评论已提交'],
])('confirms %s comments using the response state', async (audit_status, title) => {
  vi.mocked(workspace.mutate).mockResolvedValue({ audit_status })
  render(<Host />)
  fireEvent.change(screen.getByLabelText('评论内容'), { target: { value: '评论草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '提交评论' }))
  await screen.findByText(title)
  expect(screen.getByLabelText('评论内容')).toHaveProperty('value', '')
})

it('preserves rejected comment drafts without a success message', async () => {
  vi.mocked(workspace.mutate).mockRejectedValueOnce(new Error('评论失败'))
  render(<Host />)
  fireEvent.change(screen.getByLabelText('评论内容'), { target: { value: '评论草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '提交评论' }))
  await screen.findByText('评论失败')
  expect(screen.getByLabelText('评论内容')).toHaveProperty('value', '评论草稿')
  expect(screen.queryByText('评论已发布')).toBeNull()
})

it('shows the reply target and quote, sends direct parent ID and keeps the separate post draft', async () => {
  vi.mocked(workspace.mutate).mockResolvedValue({ audit_status: 'pending' })
  render(<Host />)
  fireEvent.change(screen.getByLabelText('评论内容'), { target: { value: '未提交的评论' } })
  fireEvent.click(screen.getByRole('button', { name: /^回\s*复$/ }))
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByText('回复 同学')).toBeTruthy()
  expect(await within(dialog).findByText('同学：正文')).toBeTruthy()
  fireEvent.change(within(dialog).getByRole('textbox', { name: '回复内容' }), { target: { value: '回复草稿' } })
  fireEvent.click(within(dialog).getByRole('button', { name: '发送回复' }))
  await screen.findByText('评论已提交，等待审核')
  expect(workspace.mutate).toHaveBeenCalledWith('s', 'posts/post/comments', { content: '回复草稿', parent_id: 'comment' })
  expect(screen.getByLabelText('评论内容')).toHaveProperty('value', '未提交的评论')
})

it('preserves a failed reply and its target after dismissing and reopening the editor', async () => {
  vi.mocked(workspace.mutate).mockRejectedValueOnce(Object.assign(new Error('not found'), { status: 404 }))
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: /^回\s*复$/ }))
  fireEvent.change(await screen.findByRole('textbox', { name: '回复内容' }), { target: { value: '保留的回复草稿' } })
  await waitFor(() => expect(screen.getByRole('button', { name: '发送回复' })).toHaveProperty('disabled', false))
  fireEvent.click(screen.getByRole('button', { name: '发送回复' }))
  await waitFor(() => expect(screen.getAllByText('原评论或帖子已不可用，请重新选择回复对象，草稿已保留').length).toBeGreaterThan(0))
  expect(screen.getByRole('textbox', { name: '回复内容' })).toHaveProperty('value', '保留的回复草稿')
  fireEvent.click(screen.getByRole('button', { name: '取消回复' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: /^回\s*复$/ }))
  expect(await screen.findByRole('textbox', { name: '回复内容' })).toHaveProperty('value', '保留的回复草稿')
  expect(workspace.mutate).toHaveBeenCalledTimes(1)
})

it('disables empty replies and dismisses an old school editor without a write', async () => {
  const { rerender } = render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: /^回\s*复$/ }))
  expect(await screen.findByRole('button', { name: '发送回复' })).toHaveProperty('disabled', true)
  fireEvent.change(screen.getByRole('textbox', { name: '回复内容' }), { target: { value: '过期回复' } })
  rerender(<Host school="other" />)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(workspace.mutate).not.toHaveBeenCalled()
})

it('shows direct nested reply targets and a deleted root placeholder', () => {
  const reply = item('reply', { parent_id: 'parent', author_name: '王同学', content: '考试周延长', reply_context: { state: 'available', id: 'parent', author_id: 'zhang', author_name: '张同学', excerpt: '晚上十点' } })
  render(<Host threads={[{ id: 'root', school_id: 's', post_id: 'post', root: null, reply_count: 1, replies: [reply] }]} />)
  expect(screen.getByText('原评论已不可用')).toBeTruthy()
  expect(screen.getByText('王同学')).toBeTruthy()
  expect(screen.queryByText('张同学：晚上十点')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '回复 张同学，查看引用' }))
  expect(screen.getByText('张同学：晚上十点')).toBeTruthy()
})

it('loads replies independently, pages a thread and restores its preview when collapsed', async () => {
  const preview = item('preview', { content: '预览回复', parent_id: 'comment', reply_context: { state: 'unavailable' } })
  vi.mocked(communityApi.commentReplies).mockImplementation(async (_school, _root, page = 1) => ({
    items: [item(`page-${page}`, { content: `线程第${page}页` })], page: { number: page, size: 30, has_more: page === 1 },
  }))
  render(<Host threads={[{ ...defaultThreads[0], reply_count: 32, replies: [preview] }]} />)
  expect(screen.getByText('预览回复')).toBeTruthy()
  expect(communityApi.commentReplies).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '展开剩余 31 条回复 ⌄' }))
  await screen.findByText('线程第1页')
  expect(communityApi.commentReplies).toHaveBeenCalledWith('s', 'comment', 1)
  fireEvent.click(screen.getByRole('button', { name: '下一页回复' }))
  await screen.findByText('线程第2页')
  fireEvent.click(screen.getByRole('button', { name: '收起回复' }))
  expect(screen.getByText('预览回复')).toBeTruthy()
  expect(screen.queryByText('线程第2页')).toBeNull()
})

it('locates a target outside the root page without scanning earlier pages', async () => {
  const target = item('target', { content: '很久以前的回复', parent_id: 'old-root' })
  vi.mocked(communityApi.commentContext).mockResolvedValue({
    id: 'target', school_id: 's', post_id: 'post', root_id: 'old-root', target_id: 'target',
    root: item('old-root', { content: '旧根评论' }), reply_count: 90, replies: [target], page: { number: 3, size: 30, has_more: false },
  })
  vi.mocked(communityApi.commentReplies).mockResolvedValue({ items: [target], page: { number: 3, size: 30, has_more: false } })
  render(<Host target="target" />)
  await screen.findByText('很久以前的回复')
  expect(communityApi.commentContext).toHaveBeenCalledWith('s', 'post', 'target')
  expect(communityApi.commentReplies).toHaveBeenCalledWith('s', 'old-root', 3)
  expect(communityApi.commentReplies).not.toHaveBeenCalledWith('s', 'old-root', 1)
  expect(document.getElementById('web-context-comment-target')?.className).toContain('community-comment-highlight')
})

it('ignores a reply-page response from a previous school', async () => {
  let resolve!: (value: Awaited<ReturnType<typeof communityApi.commentReplies>>) => void
  vi.mocked(communityApi.commentReplies).mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  const threads = [{ ...defaultThreads[0], reply_count: 1 }]
  const { rerender } = render(<Host threads={threads} />)
  fireEvent.click(screen.getByRole('button', { name: '展开剩余 1 条回复 ⌄' }))
  await waitFor(() => expect(communityApi.commentReplies).toHaveBeenCalledTimes(1))
  rerender(<Host school="other" threads={[]} />)
  await act(async () => { resolve({ items: [item('late', { content: '旧学校回复' })], page: undefined }) })
  expect(screen.queryByText('旧学校回复')).toBeNull()
})

it('updates a deep-link target within the same post and uses unique main/context anchors', async () => {
  const root = item()
  vi.mocked(communityApi.commentContext).mockImplementation(async (_school, _post, target) => ({
    id: target, school_id: 's', post_id: 'post', root_id: 'comment', target_id: target,
    root, reply_count: 1, replies: target === 'comment' ? [] : [item(target, { content: '第二个定位目标' })],
    page: { number: 1, size: 30, has_more: false },
  }))
  vi.mocked(communityApi.commentReplies).mockResolvedValue({ items: [item('second', { content: '第二个定位目标' })], page: { number: 1, size: 30, has_more: false } })
  const { rerender } = render(<Host target="comment" />)
  await waitFor(() => expect(document.getElementById('web-context-comment-comment')?.className).toContain('community-comment-highlight'))
  expect(document.getElementById('web-comment-comment')).toBeTruthy()
  expect(document.querySelectorAll('#web-context-comment-comment')).toHaveLength(1)
  rerender(<Host target="second" />)
  await waitFor(() => expect(document.getElementById('web-context-comment-second')?.className).toContain('community-comment-highlight'))
  expect(communityApi.commentContext).toHaveBeenLastCalledWith('s', 'post', 'second')
  expect(document.getElementById('web-context-comment-comment')?.className).not.toContain('community-comment-highlight')
})

it.each(['hidden', 'cancelled'])('revalidates an open editor after resume and clears a %s parent quote without losing its draft', async state => {
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: /^回\s*复$/ }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByText('同学：正文')
  fireEvent.change(within(dialog).getByRole('textbox', { name: '回复内容' }), { target: { value: '恢复后的回复草稿' } })
  let resolve!: (value: Awaited<ReturnType<typeof communityApi.commentContext>>) => void
  vi.mocked(communityApi.commentContext).mockReturnValueOnce(new Promise(finish => { resolve = finish }))
  fireEvent(window, new Event('blur'))
  expect(within(dialog).queryByText('同学：正文')).toBeNull()
  expect(within(dialog).getByRole('button', { name: '发送回复' })).toHaveProperty('disabled', true)
  fireEvent(window, new Event('focus'))
  await waitFor(() => expect(communityApi.commentContext).toHaveBeenCalledTimes(2))
  await act(async () => {
    resolve({
      id: 'comment', school_id: 's', post_id: 'post', root_id: 'comment', target_id: 'comment',
      root: state === 'hidden' ? null : item('comment', { account_state: 'cancelled', author_name: '账号已注销', content: '内容隐私处理中' }),
      reply_count: 0, replies: [], page: { number: 1, size: 30, has_more: false },
    })
  })
  await within(dialog).findByText('原评论已不可用，请重新选择回复对象，草稿已保留')
  expect(within(dialog).queryByText('同学：正文')).toBeNull()
  expect(within(dialog).getByRole('textbox', { name: '回复内容' })).toHaveProperty('value', '恢复后的回复草稿')
  expect(within(dialog).getByRole('button', { name: '发送回复' })).toHaveProperty('disabled', true)
  fireEvent.click(within(dialog).getByRole('button', { name: '发送回复' }))
  expect(workspace.mutate).not.toHaveBeenCalled()
})

it.each([
  [new Error('network disconnected'), '回复对象暂无法核对，请重试，草稿已保留'],
  [Object.assign(new Error('not found'), { status: 404 }), '原评论已不可用，请重新选择回复对象，草稿已保留'],
])('distinguishes temporary validation failure from an inaccessible parent', async (failure, message) => {
  vi.mocked(communityApi.commentContext).mockRejectedValueOnce(failure)
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: /^回\s*复$/ }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByText(message)
  fireEvent.change(within(dialog).getByRole('textbox', { name: '回复内容' }), { target: { value: '核对失败的草稿' } })
  expect(within(dialog).getByRole('button', { name: '发送回复' })).toHaveProperty('disabled', true)
  expect(within(dialog).queryByText('同学：正文')).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: '重新核对回复对象' }))
  await within(dialog).findByText('同学：正文')
  expect(within(dialog).getByRole('textbox', { name: '回复内容' })).toHaveProperty('value', '核对失败的草稿')
  expect(within(dialog).getByRole('button', { name: '发送回复' })).toHaveProperty('disabled', false)
  expect(workspace.mutate).not.toHaveBeenCalled()
})

it('hides a disliked direct parent and its quote while preserving other replies', async () => {
  vi.mocked(communityApi.setContentPreference).mockResolvedValue(undefined)
  const reply = item('reply', { parent_id: 'comment', author_name: '王同学', content: '继续讨论', reply_context: { state: 'available', id: 'comment', author_id: 'other', author_name: '同学', excerpt: '正文' } })
  render(<Host threads={[{ ...defaultThreads[0], replies: [reply], reply_count: 1 }]} />)
  fireEvent.click(screen.getByRole('button', { name: '回复 同学，查看引用' }))
  expect(screen.getByText('同学：正文')).toBeTruthy()
  fireEvent.click(screen.getAllByRole('button', { name: '评论更多操作' })[0])
  fireEvent.click(await screen.findByText('屏蔽这条评论（仅对你生效）'))
  await screen.findByText('该评论已被你屏蔽')
  expect(screen.queryByText('正文')).toBeNull()
  expect(screen.queryByText('同学：正文')).toBeNull()
  expect(screen.getByText('继续讨论')).toBeTruthy()
  expect(screen.getByText('▸ 回复对象已被你屏蔽')).toBeTruthy()
  expect(communityApi.setContentPreference).toHaveBeenCalledWith('s', 'comment', 'comment', true)
})

it('retains the folded author avatar request while keeping unrelated replies visible', async () => {
  vi.mocked(communityApi.authorAvatar).mockImplementation(() => new Promise(() => {}))
  vi.mocked(communityApi.setContentPreference).mockResolvedValue(undefined)
  const root = item('comment', { author_avatar_url: '/api/v1/schools/s/comments/comment/author-avatar?v=asset', author_avatar_version: 'asset' })
  const reply = item('reply', { parent_id: 'comment', author_name: '另一位同学', content: '保留的回复' })
  render(<Host threads={[{ ...defaultThreads[0], root, replies: [reply], reply_count: 1 }]} />)
  await waitFor(() => expect(communityApi.authorAvatar).toHaveBeenCalledTimes(1))
  const signal = vi.mocked(communityApi.authorAvatar).mock.calls[0][1] as AbortSignal
  fireEvent.click(screen.getAllByRole('button', { name: '评论更多操作' })[0])
  fireEvent.click(await screen.findByText('屏蔽这条评论（仅对你生效）'))
  await screen.findByText('该评论已被你屏蔽')
  expect(signal.aborted).toBe(false)
  expect(screen.getByText('保留的回复')).toBeTruthy()
})
