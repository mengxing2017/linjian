import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RegistrationBlocks } from './registration-blocks'
import { registrationBlockApi } from './api/client'

vi.mock('./api/client', () => ({ registrationBlockApi: {
  registrationBlocks: vi.fn(), cancellationReviews: vi.fn(), createRegistrationBlock: vi.fn(), revokeRegistrationBlock: vi.fn(),
} }))
const block = { id: 'block', origin: 'platform' as const, status: 'active' as const, reason: '原处置', created_at: '', revoked_at: null, revision: 1 }
beforeEach(() => {
  vi.mocked(registrationBlockApi.registrationBlocks).mockResolvedValue([])
  vi.mocked(registrationBlockApi.cancellationReviews).mockResolvedValue([])
  vi.mocked(registrationBlockApi.createRegistrationBlock).mockResolvedValue(block)
  vi.mocked(registrationBlockApi.revokeRegistrationBlock).mockResolvedValue(null)
})
afterEach(() => { cleanup(); vi.resetAllMocks() })
function show() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RegistrationBlocks accountId="account" /></QueryClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: '管理禁令' }))
}
function fill(confirmation: string) {
  fireEvent.change(screen.getByLabelText('禁令操作原因'), { target: { value: '核查后处置' } })
  fireEvent.change(screen.getByLabelText('当前管理员密码'), { target: { value: 'secret-password' } })
  fireEvent.change(screen.getByLabelText('禁令最终确认'), { target: { value: confirmation } })
}
it('confirms a registration block and clears secrets even when the list refresh fails', async () => {
  show()
  await waitFor(() => expect(registrationBlockApi.registrationBlocks).toHaveBeenCalledTimes(1))
  vi.mocked(registrationBlockApi.registrationBlocks).mockRejectedValue(new Error('读取失败'))
  fill('确认禁止注册')
  const submit = screen.getByRole('button', { name: '禁止当前选中用户的微信身份重新注册' })
  fireEvent.click(submit); fireEvent.click(submit)
  await screen.findByText('微信身份注册禁令已创建')
  await screen.findByText('禁令操作已完成，列表刷新失败，请刷新查看')
  expect(registrationBlockApi.createRegistrationBlock).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText('当前管理员密码')).toHaveProperty('value', '')
  expect(screen.getByLabelText('禁令最终确认')).toHaveProperty('value', '')
  expect(screen.queryByText('账号已解封')).toBeNull()
})
it('distinguishes revoking the registration block from unbanning the account', async () => {
  vi.mocked(registrationBlockApi.registrationBlocks).mockResolvedValue([block])
  show()
  await screen.findByText('原处置')
  fill('确认解除禁令')
  fireEvent.click(screen.getByRole('button', { name: '解除此条禁令' }))
  await screen.findByText('微信身份注册禁令已解除')
  expect(registrationBlockApi.revokeRegistrationBlock).toHaveBeenCalledExactlyOnceWith('block', 1, '核查后处置', 'secret-password')
  expect(registrationBlockApi.createRegistrationBlock).not.toHaveBeenCalled()
})
