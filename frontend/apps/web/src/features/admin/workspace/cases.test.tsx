import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Cases } from './cases'
import { ApiError, reportWorkbench, workspace, type ReportWorkbenchCase } from './api'
import { selectOption } from '../../../test/select-option'
import { SchoolPermissionsContext } from './permissions-context'

vi.mock('./api', async original => ({ ...await original<typeof import('./api')>(), workspace: { review: vi.fn() }, reportWorkbench: { queue: vi.fn(), detail: vi.fn(), dispose: vi.fn() } }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

const report: ReportWorkbenchCase = { id: 'report', school_id: 'school', post_id: 'post', comment_id: null,
  target_type: 'post', state: 'open', reporter_name: '举报人', revision: 3, content: '举报证据正文',
  resolution: '', images: [], reason_category: null, created_at: '2026-12-19T10:30:00Z', handled_at: null,
  handled_by_name: null, related_open_count: 1, disposition: null, comment_evidence: null,
  target: { title: '测试帖子', content: '帖子当前正文', revision: 7, status: 'visible' },
  allowed_actions: ['take_post_offline', 'delete_target', 'dismiss', 'uphold_no_action'] }
const permissions = ['content.case.read', 'content.case.resolve', 'content.post.read', 'content.post.visibility', 'content.post.delete', 'content.comment.read', 'content.comment.visibility']
const receipt = { id: 'disposition', case_id: 'report', state: 'resolved', case_revision: 4, action: 'take_post_offline', reason_code: 'spam', actor_id: 'operator', handled_at: report.created_at, effect: { before: 'visible', after: 'offline', previous_revision: 7, revision: 8 } } as const

function show(record = report, refresh = vi.fn(async () => {})) {
  vi.mocked(reportWorkbench.queue).mockResolvedValue({ id: 'school', open_count: 1, closed_count: 0, items: [{ ...record, target_label: '举报摘要', target_status: record.target?.status ?? null }] })
  vi.mocked(reportWorkbench.detail).mockResolvedValue(record)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = (effective: string[]) => <QueryClientProvider client={client}><SchoolPermissionsContext.Provider value={{ platform: false, effective }}><Cases school="school" refresh={refresh} /></SchoolPermissionsContext.Provider></QueryClientProvider>
  const view = render(page(permissions))
  return (effective: string[]) => view.rerender(page(effective))
}

async function decide(button: string, reason: string) {
  fireEvent.click(await screen.findByRole('button', { name: button }))
  await selectOption(await screen.findByRole('combobox', { name: '处理原因' }), reason)
}

it('opens the original public post with an anonymized author from the report', async () => {
  vi.mocked(workspace.review).mockResolvedValue({ id: 'post', school_id: 'school', school_name: '校园', author_id: null,
    author_nickname: '账号已注销', title: '测试帖子', display_label: '测试帖子', content: '完整公开帖子正文', images: [], tags: [],
    audit_status: 'approved', visibility: 'visible', revision: 7, is_top: false, created_at: report.created_at,
    content_revision: 1, review_digest: 'digest', decision_source: null, decided_at: null, moderator_id: null })
  show()
  fireEvent.click(await screen.findByRole('button', { name: '查看原文' }))
  expect(await screen.findByText('完整公开帖子正文')).toBeTruthy()
  expect(screen.getByText('账号已注销')).toBeTruthy()
  expect(workspace.review).toHaveBeenCalledWith('school', 'post', expect.any(AbortSignal))
})

it('loads the pending queue and sends a single disposition with both revisions', async () => {
  vi.mocked(reportWorkbench.dispose).mockResolvedValue(receipt)
  show()
  await screen.findByText('帖子当前正文')
  expect(reportWorkbench.queue).toHaveBeenCalledWith('school', expect.objectContaining({ state: 'open', sort: 'oldest' }), expect.any(AbortSignal))
  await decide('下架并结案', '广告引流')
  fireEvent.click(screen.getByRole('button', { name: '确认结案' }))
  await screen.findByText('本案已结案 · 已下架')
  expect(reportWorkbench.dispose).toHaveBeenCalledTimes(1)
  expect(reportWorkbench.dispose).toHaveBeenCalledWith('school', 'report', { action: 'take_post_offline', reason_code: 'spam', note: '', case_revision: 3, target_revision: 7, request_id: expect.any(String) })
})

it('requires the deletion acknowledgement and note', async () => {
  show()
  await decide('删除并结案', '骚扰')
  const confirm = screen.getByRole<HTMLButtonElement>('button', { name: '确认删除并结案' })
  fireEvent.change(screen.getByRole('textbox', { name: '内部说明（必填）' }), { target: { value: '核实后删除' } })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(screen.getByRole('checkbox', { name: '我了解删除影响，确认继续' }))
  expect(confirm.disabled).toBe(false)
  expect(reportWorkbench.dispose).not.toHaveBeenCalled()
})

it('preserves the draft after a version conflict and requires explicit reload', async () => {
  vi.mocked(reportWorkbench.dispose).mockRejectedValueOnce(new ApiError(409, 'conflict', '冲突'))
  show()
  await decide('下架并结案', '其他')
  fireEvent.change(screen.getByRole('textbox', { name: '内部说明（必填）' }), { target: { value: '审核草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '确认结案' }))
  fireEvent.click(await screen.findByRole('button', { name: '重新加载' }))
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: '下架并结案' }).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: '下架并结案' }))
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '内部说明（必填）' }).value).toBe('审核草稿')
  expect(reportWorkbench.dispose).toHaveBeenCalledTimes(1)
})

it('reuses the exact request after an unknown write result', async () => {
  vi.mocked(reportWorkbench.dispose).mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(receipt)
  show()
  await decide('下架并结案', '广告引流')
  fireEvent.click(screen.getByRole('button', { name: '确认结案' }))
  fireEvent.click(await screen.findByRole('button', { name: '重试原请求' }))
  await screen.findByText('本案已结案 · 已下架')
  expect(vi.mocked(reportWorkbench.dispose).mock.calls[1]).toEqual(vi.mocked(reportWorkbench.dispose).mock.calls[0])
})

it('shows authorized comment evidence and clears it on permission loss', async () => {
  const rerender = show({ ...report, target_type: 'comment', comment_id: 'reply', target: { content: '当前评论', revision: 4, status: 'visible' }, allowed_actions: ['hide_comment'], comment_evidence: { content: '举报时的评论证据', revision: 3, captured_at: report.created_at } })
  await screen.findByText('举报时的评论证据')
  expect(screen.getByRole('button', { name: '隐藏并结案' })).toBeTruthy()
  rerender([])
  expect(screen.queryByText('举报时的评论证据')).toBeNull()
  expect(screen.getByText('无权限查看举报')).toBeTruthy()
})
