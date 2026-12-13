import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MiniappAccountGovernance } from './account-governance'
import { registrationBlockApi } from './api/client'

vi.mock('./api/client', () => ({ registrationBlocksKey: ['linjian', 'registration-blocks'], registrationBlockApi: {
  registrationBlocks: vi.fn(), cancellationReviews: vi.fn(), createRegistrationBlock: vi.fn(), revokeRegistrationBlock: vi.fn(),
} }))
const block = { id: 'block-1', origin: 'platform' as const, status: 'active' as const, reason: '原处置', created_at: '', revoked_at: null, revision: 7 }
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
  fireEvent.click(await screen.findByRole('button', { name: '解除禁令' }))
  const dialog = within(await screen.findByRole('dialog', { name: '解除禁令' }))
  expect(dialog.getByText(/不解封原账号/)).toBeTruthy()
  fireEvent.change(dialog.getByLabelText('禁令操作原因'), { target: { value: '核查后处置' } })
  fireEvent.change(dialog.getByLabelText('当前管理员密码'), { target: { value: 'secret-password' } })
  fireEvent.change(dialog.getByLabelText('禁令最终确认'), { target: { value: '确认解除禁令' } })
  return dialog.getByRole('button', { name: '解除禁令' })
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
  expect(registrationBlockApi.cancellationReviews).toHaveBeenCalledWith(1)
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
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '解除禁令' })).toBeNull())
  expect(registrationBlockApi.revokeRegistrationBlock).toHaveBeenCalledExactlyOnceWith(block.id, block.revision, '核查后处置', 'secret-password')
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
