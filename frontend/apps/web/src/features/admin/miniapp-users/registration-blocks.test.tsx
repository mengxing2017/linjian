import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MiniappAccountGovernance } from './account-governance'
import { registrationBlockApi } from './api/client'

vi.mock('./api/client', () => ({ registrationBlocksKey: ['linjian', 'registration-blocks'], registrationBlockApi: {
  registrationBlocks: vi.fn(), cancellationReviews: vi.fn(), createRegistrationBlock: vi.fn(), revokeRegistrationBlock: vi.fn(),
} }))
const subject = { account_id: '01900000-0000-7000-8000-000000000001', lifecycle: 'active' as const, nickname: '同名用户', school_name: '示例学校', account_status: 'banned' as const }
const block = { id: 'block-1', origin: 'platform' as const, status: 'active' as const, reason: '原处置', created_at: '', revoked_at: null, revision: 7, subject }
beforeEach(() => {
  vi.mocked(registrationBlockApi.registrationBlocks).mockResolvedValue([block])
  vi.mocked(registrationBlockApi.cancellationReviews).mockResolvedValue([])
  vi.mocked(registrationBlockApi.revokeRegistrationBlock).mockResolvedValue(null)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })
function show() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MiniappAccountGovernance onLocate={vi.fn()} /></QueryClientProvider>)
}
async function fillRevoke() {
  fireEvent.click(await screen.findByRole('button', { name: '查看并核对' }))
  fireEvent.click(await screen.findByRole('button', { name: '解除禁令' }))
  const dialog = within((await screen.findByLabelText('禁令操作原因')).closest<HTMLElement>('[role="dialog"]')!)
  expect(dialog.getByText(/不解封原账号/)).toBeTruthy()
  fireEvent.change(dialog.getByLabelText('禁令操作原因'), { target: { value: '核查后处置' } })
  fireEvent.change(dialog.getByLabelText('当前管理员密码'), { target: { value: 'secret-password' } })
  fireEvent.change(dialog.getByLabelText('禁令最终确认'), { target: { value: '确认解除禁令' } })
  const submit = dialog.getByRole<HTMLButtonElement>('button', { name: '解除禁令' })
  expect(submit.disabled).toBe(true)
  fireEvent.change(dialog.getByLabelText('处置依据编号'), { target: { value: 'AP-231' } })
  expect(submit.disabled).toBe(true)
  fireEvent.click(dialog.getByRole('checkbox', { name: /已核对可信材料/ }))
  expect(submit.disabled).toBe(false)
  return submit
}
it('loads only the visible tab and keeps both pagers independent', async () => {
  vi.mocked(registrationBlockApi.registrationBlocks).mockImplementation(async (page) => page === 1 ? Array.from({ length: 30 }, (_, index) => ({ ...block, id: `rb-${index}` })) : [])
  show()
  await screen.findByText('rb-0')
  expect(registrationBlockApi.cancellationReviews).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '下一页禁令' }))
  await screen.findByText('没有更多记录')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '下一页禁令' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('tab', { name: '注销清理复核' }))
  await screen.findByText('暂无注销记录')
  expect(registrationBlockApi.cancellationReviews).toHaveBeenCalledWith(1, {}, expect.any(AbortSignal))
  expect(screen.queryByRole('button', { name: '解除禁令' })).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: '微信注册禁令' }))
  await screen.findByRole('button', { name: '上一页禁令' })
  expect(screen.getByText('第 2 页')).toBeTruthy()
})
it('revokes one selected revision and retries a failed read without repeating the write', async () => {
  show()
  const submit = await fillRevoke()
  vi.mocked(registrationBlockApi.registrationBlocks).mockRejectedValueOnce(new Error('读取失败'))
  fireEvent.click(submit)
  fireEvent.click(submit)
  await screen.findByText('该条注册禁令已解除')
  await screen.findByText('禁令操作已完成，列表刷新失败，请重试刷新。')
  expect(screen.queryByLabelText('当前管理员密码')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '重试刷新' })).toBeNull())
  expect(registrationBlockApi.revokeRegistrationBlock).toHaveBeenCalledExactlyOnceWith(block.id, {
    revision: block.revision, reason: '核查后处置', admin_password: 'secret-password', evidence_ref: 'AP-231', expected_source_account_id: subject.account_id,
  })
})

it('leaves records from an old backend without a subject read-only', async () => {
  vi.mocked(registrationBlockApi.registrationBlocks).mockResolvedValue([{ ...block, subject: undefined }])
  show()
  fireEvent.click(await screen.findByRole('button', { name: '查看并核对' }))
  expect(screen.getByText(/无法核对原账号，不允许解除/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: '解除禁令' })).toBeNull()
})

it('finds a cancelled account by receipt and links to bans of that exact original account', async () => {
  const receiptId = '01900000-0000-7000-8000-000000000002'
  vi.mocked(registrationBlockApi.cancellationReviews).mockImplementation(async (_page, filters) => filters?.record_id === receiptId ? [{
    id: receiptId, state: 'cancelled', phase: 'manual_review', created_at: '', completed_at: null, attempts: 1,
    next_retry_at: '', last_error_code: null, post_count: 2, comment_count: 1, source_events: [],
    subject: { ...subject, lifecycle: 'cancelled', nickname: null, school_name: null, account_status: null },
  }] : [])
  show()
  fireEvent.click(screen.getByRole('tab', { name: '注销清理复核' }))
  fireEvent.change(screen.getByRole('textbox', { name: '注销回执编号' }), { target: { value: receiptId } })
  fireEvent.click(screen.getByRole('button', { name: '查询' }))
  fireEvent.click(await screen.findByRole('button', { name: '查看复核' }))
  expect(screen.getByText(/绑定已释放/)).toBeTruthy()
  expect(screen.queryByText(subject.nickname)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '查询同原账号的注册禁令' }))
  await waitFor(() => expect(registrationBlockApi.registrationBlocks).toHaveBeenLastCalledWith(1, { account_id: subject.account_id }, expect.any(AbortSignal)))
})
it('requires a fresh review after a revision conflict without retrying the write', async () => {
  show()
  const submit = await fillRevoke()
  vi.mocked(registrationBlockApi.revokeRegistrationBlock).mockRejectedValueOnce(Object.assign(new Error('冲突'), { status: 409 }))
  fireEvent.click(submit)
  await screen.findByText('记录已变更。请重新加载并核对后再操作。')
  expect(registrationBlockApi.registrationBlocks).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(registrationBlockApi.registrationBlocks).toHaveBeenCalledTimes(2))
  expect(registrationBlockApi.revokeRegistrationBlock).toHaveBeenCalledTimes(1)
})
