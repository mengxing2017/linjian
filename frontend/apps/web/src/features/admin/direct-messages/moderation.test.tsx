import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DirectMessageModeration } from './moderation'
import { DirectMessageSettingsPage } from './settings'
import { directMessagesApi } from './api'

vi.mock('./api', () => ({
  directMessagesApi: { moderationList: vi.fn(), moderationView: vi.fn(), settings: vi.fn(), setSettings: vi.fn(), moderators: vi.fn(), setModerator: vi.fn() },
}))
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('requires a reason and reads the conversation through the selected school scope', async () => {
  vi.mocked(directMessagesApi.moderationList).mockResolvedValue({ items: [{ id: 'conversation', kind: 'peer', school_id: 'school', low_account_id: 'first', high_account_id: 'second', updated_at: '2026-12-18T00:00:00Z' }], next_cursor: null })
  vi.mocked(directMessagesApi.moderationView).mockResolvedValue({ id: 'conversation', review_id: 'review', messages: [{ id: 'message', seq: 1, sender_principal_id: 'first', text: '<img src=x>', created_at: '2026-12-18T00:00:00Z' }], next_before_seq: null })
  render(<DirectMessageModeration school="school" />)
  fireEvent.click(await screen.findByRole('button', { name: '查看正文' }))
  const open = screen.getByRole('button', { name: '记录事由并查阅' }) as HTMLButtonElement
  expect(open.disabled).toBe(true)
  expect(directMessagesApi.moderationView).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('查阅事由'), { target: { value: '核查违规报告' } })
  fireEvent.click(open)
  await screen.findByText('<img src=x>')
  expect(directMessagesApi.moderationView).toHaveBeenCalledWith('school', 'conversation', { reason: '核查违规报告' }, expect.any(AbortSignal))
  fireEvent.click(screen.getByRole('button', { name: '关闭正文' }))
  expect(screen.queryByText('<img src=x>')).toBeNull()
})

it('closes private messages with one click and displays the persisted state', async () => {
  const open = { id: 'settings', enabled: true, revision: 0, include_prior_history: false, changed_at: '2026-12-18T00:00:00Z' }
  const closed = { ...open, enabled: false, revision: 1 }
  vi.mocked(directMessagesApi.settings).mockResolvedValueOnce(open).mockResolvedValue(closed)
  vi.mocked(directMessagesApi.setSettings).mockResolvedValue(closed)
  vi.mocked(directMessagesApi.moderators).mockResolvedValue({ items: [], next_cursor: null })
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  render(<QueryClientProvider client={cache}><DirectMessageSettingsPage account="admin" /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: '一键关闭私信' }))
  await waitFor(() => expect(directMessagesApi.setSettings).toHaveBeenCalledWith({ enabled: false, revision: 0 }))
  await screen.findByText('已关闭')
})

it('selects authorization by login account and refreshes the filtered list after self-revocation', async () => {
  const admin = { id: 'internal-admin-uuid', display_name: '林晓', username: 'lin.xiao', can_view: true }
  const other = { id: 'internal-other-uuid', display_name: '林晓', username: 'lin.xiao.ops', can_view: false }
  vi.mocked(directMessagesApi.settings).mockRejectedValue(new Error('settings offline'))
  vi.mocked(directMessagesApi.moderators).mockImplementation(async filter => ({
    items: filter?.status === 'granted' ? (admin.can_view ? [admin] : []) : [admin, other], next_cursor: null,
  }))
  vi.mocked(directMessagesApi.setModerator).mockImplementation(async (id, can_view) => {
    admin.can_view = can_view
    return { id, can_view }
  })
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  const grantKey = ['linjian', 'direct-message-moderator', admin.id]
  cache.setQueryData(grantKey, { id: admin.id, can_view: true })
  render(<QueryClientProvider client={cache}><DirectMessageSettingsPage account={admin.id} /></QueryClientProvider>)
  await screen.findByText(other.username)
  expect(screen.queryByText(admin.id)).toBeNull()
  expect(screen.getAllByText('林晓')).toHaveLength(2)
  fireEvent.change(screen.getByRole('textbox', { name: '搜索姓名或登录账号' }), { target: { value: ' 林晓 ' } })
  fireEvent.click(within(screen.getByRole('group', { name: '查阅授权状态' })).getByRole('button', { name: '已授权' }))
  fireEvent.click(await screen.findByRole('button', { name: '撤销授权 lin.xiao' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog.textContent).toContain('林晓（lin.xiao）')
  expect(dialog.textContent).not.toContain(other.username)
  expect(directMessagesApi.setModerator).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: '确认撤销' }))
  await screen.findByText('没有符合条件的管理员。')
  expect(directMessagesApi.setModerator).toHaveBeenCalledExactlyOnceWith(admin.id, false)
  expect(directMessagesApi.moderators).toHaveBeenLastCalledWith({ search: '林晓', status: 'granted' }, undefined, expect.any(AbortSignal))
  expect(cache.getQueryData(grantKey)).toEqual({ id: admin.id, can_view: false })
})
