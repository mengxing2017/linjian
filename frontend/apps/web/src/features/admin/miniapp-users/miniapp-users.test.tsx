import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MiniappUsers } from './index'
import { miniappUsers, type MiniappUser } from './api'
import { registrationBlockApi } from './api/client'
vi.mock('./api', () => ({
  miniappUsers: { list: vi.fn(), detail: vi.fn(), status: vi.fn(), avatar: vi.fn() },
}))
vi.mock('./api/client', () => ({ registrationBlocksKey: ['linjian', 'registration-blocks'], registrationBlockApi: {
  registrationBlocks: vi.fn(), cancellationReviews: vi.fn(), createRegistrationBlock: vi.fn(), revokeRegistrationBlock: vi.fn(),
} }))
const user: MiniappUser = {
  id: 'user-1',
  account_kind: 'ordinary',
  nickname: '校园注册用户',
  avatar_url: null,
  avatar_asset_id: null,
  mobile: '13800138000',
  school_id: 'school-1',
  school_name: '示例学校',
  post_count: 3,
  created_at: '2026-11-09T00:00:00Z',
  status: 'normal',
  revision: 2,
}
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
function mount(admin: boolean, platformAdmin = false) {
  vi.mocked(miniappUsers.list).mockResolvedValue({ items: [user] })
  vi.mocked(miniappUsers.detail).mockResolvedValue(user)
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MiniappUsers school="school-1" platformAdmin={platformAdmin} schoolAdmin={admin} schools={[]} />
    </QueryClientProvider>,
  )
}
it('shows all seven attributes and keeps school operators read-only', async () => {
  mount(false)
  await screen.findByText('校园注册用户')
  for (const title of ['头像', '昵称', '手机号', '微信手机号认证', '所属学校', '发帖数', '创建时间', '状态'])
    expect(screen.getByRole('columnheader', { name: title === '手机号' ? /^手机号$/ : new RegExp(title) })).toBeTruthy()
  expect(screen.getByText('13800138000')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /详\s*情/ }))
  await screen.findByText('用户 ID', {}, { timeout: 5000 })
  expect(screen.queryByRole('button', { name: '封禁账号' })).toBeNull()
  expect(screen.queryByRole('button', { name: '纠正手机号' })).toBeNull()
  expect(miniappUsers.list).toHaveBeenCalledWith('school-1', {}, expect.any(AbortSignal))
})
it('requires a reason and submits the user revision when banning within the school', async () => {
  mount(true)
  await screen.findByText('校园注册用户')
  fireEvent.click(screen.getByRole('button', { name: /详\s*情/ }))
  await waitFor(() => expect(miniappUsers.detail).toHaveBeenCalled(), { timeout: 5000 })
  fireEvent.click(await screen.findByRole('button', { name: '封禁账号' }, { timeout: 5000 }))
  const dialog = (await screen.findByLabelText('操作原因')).closest<HTMLElement>('[role="dialog"]')!
  const confirm = within(dialog).getByRole<HTMLButtonElement>('button', { name: '封禁账号' })
  expect(confirm.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('操作原因'), { target: { value: '违反学校规则' } })
  expect(confirm.disabled).toBe(true)
  fireEvent.mouseDown(screen.getByLabelText('封禁时长'))
  fireEvent.click(await screen.findByText('3 天'))
  fireEvent.click(confirm)
  await waitFor(() =>
    expect(miniappUsers.status).toHaveBeenCalledWith('school-1', user, 'banned', '违反学校规则', { operation: 'ban', duration_seconds: 259_200 }),
  )
})

it('keeps registration date filters in Shanghai day boundaries and clears them', async () => {
  mount(false)
  await screen.findByText('校园注册用户')
  fireEvent.click(screen.getByRole('button', { name: '更多筛选' }))
  for (const [label, value] of [['注册开始日期', '2026-12-15'], ['注册结束日期', '2026-12-16']]) {
    const input = screen.getByLabelText(label)
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })
  }
  await waitFor(() => expect(miniappUsers.list).toHaveBeenLastCalledWith('school-1', {
    page: 1,
    created_from: '2026-12-15T00:00:00+08:00',
    created_to: '2026-12-16T23:59:59.999+08:00',
  }, expect.any(AbortSignal)))
  for (const clear of screen.getAllByRole('button', { name: '清除' })) fireEvent.click(clear)
  await waitFor(() => expect(miniappUsers.list).toHaveBeenLastCalledWith('school-1', {
    page: 1, created_from: undefined, created_to: undefined,
  }, expect.any(AbortSignal)))
})

it('keeps governance reads off the user page and creates only for the loaded account', async () => {
  mount(false, true)
  await screen.findByText(user.nickname)
  expect(screen.queryByText(/用户由微信小程序注册/)).toBeNull()
  expect(screen.queryByRole('button', { name: '禁止该微信身份注册' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /详\s*情/ }))
  fireEvent.click(await screen.findByRole('button', { name: '禁止该微信身份注册' }))
  const dialog = within((await screen.findByLabelText('禁令操作原因')).closest<HTMLElement>('[role="dialog"]')!)
  expect(dialog.getByText(`目标账号：${user.nickname} · ${user.id} · ${user.school_name}`)).toBeTruthy()
  vi.mocked(registrationBlockApi.createRegistrationBlock).mockResolvedValue({ id: 'block-1', status: 'active' })
  fireEvent.change(dialog.getByLabelText('禁令操作原因'), { target: { value: '原因' } })
  fireEvent.change(dialog.getByLabelText('当前管理员密码'), { target: { value: 'password' } })
  fireEvent.change(dialog.getByLabelText('禁令最终确认'), { target: { value: '确认禁止注册' } })
  fireEvent.click(dialog.getByRole('button', { name: '禁止该微信身份注册' }))
  await screen.findByText('微信身份注册禁令已建立：block-1')
  expect(registrationBlockApi.createRegistrationBlock).toHaveBeenCalledWith(user.id, '原因', 'password')
  expect(registrationBlockApi.registrationBlocks).not.toHaveBeenCalled()
  expect(registrationBlockApi.cancellationReviews).not.toHaveBeenCalled()
})
