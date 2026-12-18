import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DirectMessageModeration, DirectMessageSettingsPage } from './moderation'
import { directMessagesApi } from './api'

vi.mock('./api', () => ({
  directMessagesApi: { moderationList: vi.fn(), moderationView: vi.fn(), settings: vi.fn(), setSettings: vi.fn(), moderator: vi.fn() },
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
  vi.mocked(directMessagesApi.moderator).mockResolvedValue({ id: 'admin', can_view: false })
  const cache = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })
  render(<QueryClientProvider client={cache}><DirectMessageSettingsPage account="admin" /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: '关闭私信' }))
  await waitFor(() => expect(directMessagesApi.setSettings).toHaveBeenCalledWith({ enabled: false, revision: 0 }))
  await screen.findByText(/已关闭 ·/)
})
