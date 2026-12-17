import { PermissionFixture } from '../../../test/permissions'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render as renderView, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Cases } from './cases'
import { workspace, ApiError, type CaseManagementView, type PostReview } from './api'
import { selectOption } from '../../../test/select-option'
import { SchoolPermissionsContext } from './permissions-context'
vi.mock('./api', async importOriginal => ({ ...await importOriginal<typeof import('./api')>(), workspace: { cases: vi.fn(), caseDetail: vi.fn(), resolveCase: vi.fn(), review: vi.fn(), reviewImage: vi.fn() } }))
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks() })
const record: CaseManagementView = { id: 'case', school_id: 'school', account_id: 'reporter', kind: 'feedback', post_id: null, content: '完整反馈原因', contact: '联系信息', images: [], state: 'open', resolution: '', revision: 1, created_at: '2026-11-10T01:00:00Z', title: '意见反馈', post_display_label: null, reporter_name: '提交人昵称', school_name: '甲学校', handled_at: null, handled_by: null }
const report: CaseManagementView = { ...record, id: 'report', kind: 'report', post_id: 'post', content: '举报原因正文', post_display_label: '帖子概览' }
const post: PostReview = {
  id: 'post', school_id: 'school', school_name: '甲学校', author_id: 'author', author_nickname: '帖子作者',
  title: '帖子完整标题', display_label: '帖子概览', content: '帖子完整正文\n原文最后一行', created_at: record.created_at,
  images: [], tags: [], audit_status: 'pending', visibility: 'offline', audience: 'author_only', is_top: false,
  revision: 3, content_revision: 2, review_digest: 'digest', decision_source: null, decided_at: null, moderator_id: null,
}
const readPermissions = ['content.case.read', 'content.post.read']
const refresh = async () => {}
function show(permissions?: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (school: string, effective?: string[]) => <QueryClientProvider client={client}>
    {effective ? <SchoolPermissionsContext.Provider value={{ platform: false, effective }}><Cases school={school} refresh={refresh} /></SchoolPermissionsContext.Provider> : <Cases school={school} refresh={refresh} />}
  </QueryClientProvider>
  const view = render(page('school', permissions))
  return (school: string, effective = permissions) => view.rerender(<PermissionFixture>{page(school, effective)}</PermissionFixture>)
}
it('shows the report target and applies state and search queries', async () => {
  vi.mocked(workspace.cases).mockResolvedValue({ items: [record] })
  show()
  await screen.findByText('完整反馈原因')
  expect(screen.queryByRole('button', { name: '查看原文' })).toBeNull()
  expect(screen.getAllByRole('columnheader').map(h => h.textContent)).toEqual(['内容概览 / 名称', '举报目标', '举报原因', '举报人', '学校', '处理状态', '举报时间', '处理时间', '操作'])
  expect(screen.getByText('提交人昵称')).toBeTruthy()
  expect(screen.getByText('—')).toBeTruthy()
  await selectOption(screen.getByLabelText('处理状态'), '已驳回')
  await waitFor(() => expect(workspace.cases).toHaveBeenLastCalledWith('school', expect.stringContaining('status=dismissed'), expect.any(AbortSignal)))
  fireEvent.change(screen.getByLabelText('搜索内容'), { target: { value: '提交人昵称' } })
  fireEvent.keyDown(screen.getByLabelText('搜索内容'), { key: 'Enter', code: 'Enter' })
  await waitFor(() => {
    const query = new URLSearchParams(vi.mocked(workspace.cases).mock.lastCall![1])
    expect(query.get('search')).toBe('提交人昵称')
    expect(query.get('page[number]')).toBe('1')
  })
})

it('loads protected comment evidence and sends both revisions when hiding and resolving', async () => {
  const commentCase: CaseManagementView = { ...report, comment_id: 'reply', target_type: 'comment', reason_category: 'harassment' }
  vi.mocked(workspace.cases).mockResolvedValue({ items: [commentCase] })
  vi.mocked(workspace.caseDetail).mockResolvedValue({ ...commentCase,
    comment_evidence: { comment_id: 'reply', post_id: 'post', root_id: 'root', content: '举报时的原文', revision: 4, captured_at: record.created_at },
    comment_current: { id: 'reply', root_id: 'root', revision: 7, visibility: 'visible', audit_status: 'approved', deleted: false },
  })
  vi.mocked(workspace.resolveCase).mockResolvedValue({ ...commentCase, state: 'resolved' })
  show(['content.case.read', 'content.case.resolve', 'content.comment.read', 'content.comment.visibility'])
  fireEvent.click(await screen.findByRole('button', { name: /详\s*情/ }))
  const drawer = within(await screen.findByRole('dialog'))
  await drawer.findByText('举报时的原文')
  expect(drawer.queryByRole('button', { name: '删除并结案' })).toBeNull()
  fireEvent.change(drawer.getByLabelText('处理说明'), { target: { value: '已核实' } })
  await selectOption(drawer.getByLabelText('处理结果'), '已处理')
  fireEvent.click(drawer.getByRole('button', { name: '隐藏并结案' }))
  fireEvent.click(await screen.findByRole('button', { name: /确\s*认/ }))
  await waitFor(() => expect(workspace.resolveCase).toHaveBeenCalledWith('school', 'report', {
    revision: 1, state: 'resolved', resolution: '已核实', comment_action: 'hide', comment_revision: 7,
  }))
})

it('opens the latest read-only original from the list and preserves the filtered page', async () => {
  vi.mocked(workspace.cases).mockResolvedValue({ items: [{ ...report, state: 'resolved' }], page: { number: 1, size: 30, has_more: true } })
  vi.mocked(workspace.review).mockResolvedValue(post)
  show(readPermissions)
  await screen.findByText('帖子概览')
  await selectOption(screen.getByLabelText('处理状态'), '已处理')
  const search = screen.getByLabelText('搜索内容')
  fireEvent.change(search, { target: { value: '帖子' } })
  fireEvent.keyDown(search, { key: 'Enter', code: 'Enter' })
  fireEvent.click(await screen.findByRole('button', { name: '下一页' }))
  await screen.findByText('第 2 页')
  const trigger = await screen.findByRole('button', { name: '查看原文' })
  expect(workspace.review).not.toHaveBeenCalled()
  trigger.focus()
  fireEvent.click(trigger)
  const dialog = within(await screen.findByRole('dialog'))
  const body = await dialog.findByText('帖子完整正文 原文最后一行')
  expect(body.textContent).toBe(post.content)
  expect(dialog.getByText('帖子完整标题')).toBeTruthy()
  expect(dialog.getByText('帖子作者')).toBeTruthy()
  expect(dialog.getByText('仅自己可见')).toBeTruthy()
  expect(dialog.getByText('待审核')).toBeTruthy()
  expect(dialog.getByText('已下架')).toBeTruthy()
  expect(dialog.queryByRole('button', { name: /审核|编辑|删除|置顶|保存/ })).toBeNull()
  expect(workspace.review).toHaveBeenCalledWith('school', 'post', expect.any(AbortSignal))
  fireEvent.click(dialog.getByRole('button', { name: /close|关闭/i }))
  await waitFor(() => expect(document.activeElement).toBe(trigger))
  expect(screen.getByText('第 2 页')).toBeTruthy()
  expect(search).toHaveProperty('value', '帖子')
  const query = new URLSearchParams(vi.mocked(workspace.cases).mock.lastCall![1])
  expect([query.get('page[number]'), query.get('status'), query.get('search')]).toEqual(['2', 'resolved', '帖子'])
})

it('expands the original in the case drawer without resetting the resolution draft', async () => {
  vi.mocked(workspace.cases).mockResolvedValue({ items: [report] })
  vi.mocked(workspace.review).mockResolvedValue({ ...post, title: '', visibility: 'hidden' })
  show([...readPermissions, 'content.case.resolve'])
  fireEvent.click(await screen.findByRole('button', { name: /详\s*情/ }))
  const detail = within(await screen.findByRole('dialog'))
  const draft = detail.getByLabelText('处理说明')
  fireEvent.change(draft, { target: { value: '待提交的草稿' } })
  fireEvent.click(detail.getByRole('button', { name: '查看原文' }))
  await detail.findByText('帖子完整正文 原文最后一行')
  expect(detail.getByText('已隐藏')).toBeTruthy()
  fireEvent.click(detail.getByRole('button', { name: '收起原文' }))
  expect(detail.queryByText('帖子完整正文 原文最后一行')).toBeNull()
  expect(draft).toHaveProperty('value', '待提交的草稿')
  expect(workspace.resolveCase).not.toHaveBeenCalled()
})

it.each([
  [report, ['content.case.read'], '无权限查看帖子原文'],
  [{ ...report, post_id: null }, readPermissions, '未关联帖子'],
  [{ ...report, school_id: 'other' }, readPermissions, '帖子原文不可用'],
] as const)('does not request an inaccessible or unlinked case #%#', async (item, permissions, hint) => {
  vi.mocked(workspace.cases).mockResolvedValue({ items: [item] })
  show([...permissions])
  fireEvent.click(await screen.findByRole('button', { name: /详\s*情/ }))
  expect(await screen.findByText(hint)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '查看原文' })).toBeNull()
  expect(workspace.review).not.toHaveBeenCalled()
})

it.each([
  [401, '登录已失效，请重新登录后查看'],
  [403, '无权限查看帖子原文'],
  [404, '帖子原文不可用，可能已删除'],
] as const)('shows a fresh failure (%i) instead of previously viewed text', async (status, message) => {
  vi.mocked(workspace.cases).mockResolvedValue({ items: [{ ...report, post_display_label: null }] })
  vi.mocked(workspace.review).mockResolvedValueOnce(post).mockRejectedValueOnce(new ApiError(status, 'error', '内部信息'))
  show(readPermissions)
  const trigger = await screen.findByRole('button', { name: '查看原文' })
  fireEvent.click(trigger)
  await screen.findByText('帖子完整正文 原文最后一行')
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close|关闭/i }))
  fireEvent.click(trigger)
  expect(screen.queryByText('帖子完整正文 原文最后一行')).toBeNull()
  expect(await screen.findByText(message)).toBeTruthy()
  expect(screen.getByText('举报原因正文')).toBeTruthy()
})

it('retries a failed original and keeps the text if a post attachment fails', async () => {
  const asset = '00000000-0000-4000-8000-000000000001'
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:case-post-original'
    static revokeObjectURL = vi.fn()
  })
  vi.mocked(workspace.cases).mockResolvedValue({ items: [report] })
  vi.mocked(workspace.review).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ...post, images: [`/api/v1/schools/school/media/${asset}`] })
  vi.mocked(workspace.reviewImage).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new ArrayBuffer(4))
  show(readPermissions)
  fireEvent.click(await screen.findByRole('button', { name: '查看原文' }))
  fireEvent.click(await screen.findByRole('button', { name: '重试读取原文' }))
  expect(await screen.findByText('附件 1 读取失败，请重试')).toBeTruthy()
  expect(screen.getByText('帖子完整正文 原文最后一行')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重试附件 1' }))
  expect(await screen.findByAltText('帖子附件 1')).toHaveProperty('src', 'blob:case-post-original')
  expect(workspace.reviewImage).toHaveBeenCalledWith('school', asset, expect.any(AbortSignal))
})

it('aborts and clears the preview when permission is revoked or the school changes', async () => {
  vi.mocked(workspace.cases).mockResolvedValue({ items: [report] })
  let finish: (value: PostReview) => void = () => {}
  vi.mocked(workspace.review).mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const rerender = show(readPermissions)
  fireEvent.click(await screen.findByRole('button', { name: '查看原文' }))
  const first = vi.mocked(workspace.review).mock.lastCall?.[2]
  expect(first?.aborted).toBe(false)
  rerender('school', ['content.post.read'])
  expect(first?.aborted).toBe(true)
  rerender('school')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: '查看原文' }))
  const second = vi.mocked(workspace.review).mock.lastCall?.[2]
  expect(second?.aborted).toBe(false)
  rerender('other')
  expect(second?.aborted).toBe(true)
  await act(async () => { finish(post) })
  expect(screen.queryByText('帖子完整正文 原文最后一行')).toBeNull()
})
it('keeps a conflict draft and requires successful explicit reload before using the new revision', async () => {
  vi.mocked(workspace.cases).mockResolvedValue({ items: [record] })
  vi.mocked(workspace.resolveCase).mockRejectedValueOnce(new ApiError(409, 'conflict', '版本冲突'))
  show()
  const row = within((await screen.findByText('完整反馈原因')).closest('tr')!)
  fireEvent.click(row.getByRole('button', { name: /详\s*情/ }))
  const detail = within(await screen.findByRole('dialog'))
  fireEvent.change(detail.getByLabelText('处理说明'), { target: { value: '保留我的处理草稿' } })
  await selectOption(detail.getByLabelText('处理结果'), '已处理')
  fireEvent.click(detail.getByRole('button', { name: /^保\s*存$/ }))
  await detail.findByText('案件已发生变化，草稿已保留，请重新加载后再处理')
  expect(detail.getByRole('button', { name: /^保\s*存$/ })).toHaveProperty('disabled', true)
  vi.mocked(workspace.cases).mockRejectedValueOnce(new Error('重载失败'))
  fireEvent.click(detail.getByRole('button', { name: '重新加载案件' }))
  await waitFor(() => expect(detail.getByRole('button', { name: '重新加载案件' })).toHaveProperty('disabled', false))
  expect(detail.getByRole('button', { name: /^保\s*存$/ })).toHaveProperty('disabled', true)
  vi.mocked(workspace.cases).mockResolvedValue({ items: [{ ...record, revision: 2 }] })
  vi.mocked(workspace.resolveCase).mockResolvedValue({ ...record, state: 'resolved', revision: 3, resolution: '保留我的处理草稿', handled_at: '2026-11-10T02:00:00Z', handled_by: 'operator' })
  fireEvent.click(detail.getByRole('button', { name: '重新加载案件' }))
  await waitFor(() => expect(detail.getByRole('button', { name: /^保\s*存$/ })).toHaveProperty('disabled', false))
  expect(detail.getByLabelText('处理说明')).toHaveProperty('value', '保留我的处理草稿')
  fireEvent.click(detail.getByRole('button', { name: /^保\s*存$/ }))
  await waitFor(() => expect(workspace.resolveCase).toHaveBeenLastCalledWith('school', 'case', { revision: 2, state: 'resolved', resolution: '保留我的处理草稿' }))
})

function render(ui: Parameters<typeof renderView>[0]) { return renderView(<PermissionFixture>{ui}</PermissionFixture>) }
