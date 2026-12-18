import { PermissionFixture } from '../../../test/permissions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render as renderView, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CommentReviews } from './comment-reviews'
import { workspace, type School } from './api'
import { schoolDefaults } from '../../../test/school'
import { SchoolPermissionsContext } from './permissions-context'

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock('./api', () => ({ workspace: { list: vi.fn(), commentDetail: vi.fn(), mutate: vi.fn(), setCommentVisibility: vi.fn(), deleteComment: vi.fn() } }))
vi.mock('../../../shared/use-dialogs', () => ({
  useDialogs: () => ({ contextHolder: null, prompt: async () => '已核对评论', confirm }),
}))

afterEach(() => { cleanup(); vi.resetAllMocks() })
beforeEach(() => {
  vi.mocked(workspace.commentDetail).mockImplementation(async () => {
    const latest = vi.mocked(workspace.list).mock.results.at(-1)?.value
    return (await latest).items[0]
  })
})

it('keeps a comment identifiable when its parent post is unavailable', async () => {
  vi.mocked(workspace.list).mockResolvedValue({ items: [{ id: 'comment', post_display_label: null, content: '保留的评论', audit_status: 'pending', revision: 1 }] })
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CommentReviews school={{ ...schoolDefaults, id: 'school', name: '学校', revision: 1, config: {} }} refresh={async () => {}} />
  </QueryClientProvider>)
  const row = within((await screen.findByText('保留的评论')).closest('tr')!)
  expect(screen.queryByText('查询结果')).toBeNull()
  expect(screen.getByLabelText('搜索内容').closest('.content-management-toolbar')).toBeTruthy()
  expect(screen.getByRole('columnheader', { name: '所属帖子' })).toBeTruthy()
  expect(row.getByRole('button', { name: '所属帖子不可用' })).toBeTruthy()
})

it('requires reloading a conflicted comment before submitting its new revision', async () => {
  const comment = { id: 'comment', content: '原评论', post_display_label: '所属帖子', author_name: '作者昵称', audit_status: 'pending', revision: 1 }
  vi.mocked(workspace.list).mockResolvedValue({ items: [comment] })
  vi.mocked(workspace.mutate).mockRejectedValueOnce(Object.assign(new Error('版本冲突'), { status: 409 }))
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const refresh = vi.fn().mockResolvedValue(undefined)
  render(<QueryClientProvider client={cache}>
    <CommentReviews school={{ ...schoolDefaults, id: 'school', name: '学校', revision: 1, config: {} }} refresh={refresh} />
  </QueryClientProvider>)
  const row = within((await screen.findByText('原评论')).closest('tr')!)
  fireEvent.click(row.getByRole('button', { name: /详\s*情/ }))
  const drawer = await screen.findByRole('dialog')
  const detail = within(drawer)
  const reject = await detail.findByRole('button', { name: /^拒\s*绝$/ })
  const footer = reject.closest<HTMLElement>('.ant-drawer-footer')!
  expect(footer).toBeTruthy()
  expect(within(footer).getByRole('button', { name: '通过审核' })).toBeTruthy()
  expect(within(footer).getByRole('button', { name: '撤销审核' })).toBeTruthy()
  expect(row.queryByRole('button', { name: /^拒\s*绝$/ })).toBeNull()
  expect(detail.queryByRole('button', { name: /^隐\s*藏$/ })).toBeNull()
  expect(detail.queryByRole('button', { name: /^删\s*除$/ })).toBeNull()
  fireEvent.click(reject)
  await detail.findByText('内容已变更，请重新加载并核对全文。')
  expect(detail.getByRole('button', { name: /^拒\s*绝$/ })).toHaveProperty('disabled', true)
  expect(refresh).not.toHaveBeenCalled()

  vi.mocked(workspace.list).mockResolvedValue({ items: [{ ...comment, content: '新评论', revision: 2 }] })
  vi.mocked(workspace.mutate).mockResolvedValue({ id: comment.id })
  fireEvent.click(detail.getByRole('button', { name: '重新加载全文' }))
  await detail.findByText('新评论')
  await waitFor(() => expect(detail.getByRole('button', { name: /^拒\s*绝$/ })).toHaveProperty('disabled', false))
  fireEvent.click(detail.getByRole('button', { name: /^拒\s*绝$/ }))
  await waitFor(() => expect(workspace.mutate).toHaveBeenLastCalledWith('school', 'comments/comment/moderation-decisions', {
    revision: 2, decision: 'rejected', reason: '已核对评论',
  }))
  await waitFor(() => expect(drawer.isConnected).toBe(false))
  expect(refresh).toHaveBeenCalledOnce()
})

it.each([
  ['visible', /^隐\s*藏$/, 'hidden'],
  ['hidden', '设为正常', 'visible'],
] as const)('changes %s visibility without submitting a moderation decision', async (visibility, action, target) => {
  vi.mocked(workspace.list).mockResolvedValue({ items: [{
    id: 'comment', content: '评论正文', audit_status: 'rejected', visibility, revision: 7,
  }] })
  vi.mocked(workspace.setCommentVisibility).mockResolvedValue({ id: 'comment' } as never)
  const refresh = vi.fn().mockResolvedValue(undefined)
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CommentReviews school={{ ...schoolDefaults, id: 'school', name: '学校', revision: 1, config: {} }} refresh={refresh} />
  </QueryClientProvider>)
  const row = within((await screen.findByText('评论正文')).closest('tr')!)
  vi.mocked(workspace.list).mockResolvedValue({ items: [{ id: 'comment', content: '评论正文', audit_status: 'rejected', visibility: target, revision: 8 }] })
  fireEvent.click(row.getByRole('button', { name: action }))
  await waitFor(() => expect(workspace.setCommentVisibility).toHaveBeenCalledWith('school', 'comment', { revision: 7, visibility: target, reason: '已核对评论' }))
  await row.findByRole('button', { name: target === 'hidden' ? '设为正常' : /^隐\s*藏$/ })
  expect(workspace.commentDetail).not.toHaveBeenCalled()
  expect(workspace.mutate).not.toHaveBeenCalled()
  expect(refresh).toHaveBeenCalledOnce()
})

function render(ui: Parameters<typeof renderView>[0]) { return renderView(<PermissionFixture>{ui}</PermissionFixture>) }

async function renderDeletionRow({ refresh = vi.fn().mockResolvedValue(undefined), permissions = ['content.comment.delete'], status = 'normal' }: {
  refresh?: ReturnType<typeof vi.fn>
  permissions?: readonly string[]
  status?: School['status']
} = {}) {
  vi.mocked(workspace.list).mockResolvedValue({ items: [{ id: 'comment', content: '待删除评论', revision: 7 }] })
  render(<SchoolPermissionsContext.Provider value={{ platform: false, effective: permissions }}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CommentReviews school={{ ...schoolDefaults, id: 'school', name: '学校', revision: 1, config: {}, status }} refresh={refresh} />
    </QueryClientProvider>
  </SchoolPermissionsContext.Provider>)
  const row = (await screen.findByText('待删除评论')).closest('tr')!
  return { row, actions: within(row), refresh }
}

it('deletes a confirmed comment with its current revision and refreshes the list', async () => {
  confirm.mockResolvedValue(true)
  vi.mocked(workspace.deleteComment).mockResolvedValue(null)
  const { row, actions, refresh } = await renderDeletionRow()
  vi.mocked(workspace.list).mockResolvedValue({ items: [] })
  fireEvent.click(actions.getByRole('button', { name: /^删\s*除$/ }))
  await waitFor(() => expect(workspace.deleteComment).toHaveBeenCalledWith('school', { id: 'comment', revision: 7, reason: '已核对评论' }))
  await waitFor(() => expect(row.isConnected).toBe(false))
  expect(refresh).toHaveBeenCalledOnce()
})

it('keeps a comment when deletion confirmation is cancelled', async () => {
  confirm.mockResolvedValue(false)
  const { actions, refresh } = await renderDeletionRow()
  fireEvent.click(actions.getByRole('button', { name: /^删\s*除$/ }))
  await waitFor(() => expect(confirm).toHaveBeenCalledOnce())
  expect(workspace.deleteComment).not.toHaveBeenCalled()
  expect(refresh).not.toHaveBeenCalled()
})

it.each([
  { permissions: [], status: 'normal' },
  { permissions: ['content.comment.delete'], status: 'hidden' },
] as const)('disables deletion when permission or school state prevents writes: %j', async options => {
  const { actions } = await renderDeletionRow(options)
  expect(actions.getByRole('button', { name: /^删\s*除$/ })).toHaveProperty('disabled', true)
  expect(workspace.deleteComment).not.toHaveBeenCalled()
})

it('requires reloading after a deletion conflict and uses the updated revision', async () => {
  confirm.mockResolvedValue(true)
  vi.mocked(workspace.deleteComment).mockRejectedValueOnce(Object.assign(new Error('版本冲突'), { status: 409 })).mockResolvedValueOnce(null)
  const { actions, row } = await renderDeletionRow()
  fireEvent.click(actions.getByRole('button', { name: /^删\s*除$/ }))
  await actions.findByText('评论已变更，请刷新列表后核对。')
  expect(actions.getByRole('button', { name: /^删\s*除$/ })).toHaveProperty('disabled', true)
  vi.mocked(workspace.list).mockResolvedValue({ items: [{ id: 'comment', content: '更新的评论', revision: 8 }] })
  fireEvent.click(actions.getByRole('button', { name: '刷新列表' }))
  await actions.findByText('更新的评论')
  await waitFor(() => expect(actions.getByRole('button', { name: /^删\s*除$/ })).toHaveProperty('disabled', false))
  vi.mocked(workspace.list).mockResolvedValue({ items: [] })
  fireEvent.click(actions.getByRole('button', { name: /^删\s*除$/ }))
  await waitFor(() => expect(workspace.deleteComment).toHaveBeenLastCalledWith('school', { id: 'comment', revision: 8, reason: '已核对评论' }))
  await waitFor(() => expect(row.isConnected).toBe(false))
})

it('retries a failed refresh without deleting the comment again', async () => {
  confirm.mockResolvedValue(true)
  vi.mocked(workspace.deleteComment).mockResolvedValue(null)
  const refresh = vi.fn().mockRejectedValueOnce(new Error('刷新失败')).mockResolvedValue(undefined)
  const { actions, row } = await renderDeletionRow({ refresh })
  fireEvent.click(actions.getByRole('button', { name: /^删\s*除$/ }))
  await actions.findByText('评论已删除，列表刷新失败，请重试刷新')
  expect(actions.getByRole('button', { name: /^删\s*除$/ })).toHaveProperty('disabled', true)
  vi.mocked(workspace.list).mockResolvedValue({ items: [] })
  fireEvent.click(actions.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(row.isConnected).toBe(false))
  expect(workspace.deleteComment).toHaveBeenCalledOnce()
  expect(refresh).toHaveBeenCalledTimes(2)
})
