import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DirectMessageModeration } from './moderation'
import { DirectMessageSettingsPage } from './settings'
import { ApiError, directMessagesApi, type ModerationConversation, type ModerationTimeline } from './api'

vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  directMessagesApi: { moderationList: vi.fn(), moderationView: vi.fn(), settings: vi.fn(), setSettings: vi.fn(), moderators: vi.fn(), setModerator: vi.fn() },
}))
afterEach(() => { cleanup(); vi.resetAllMocks() })

const activity = '2026-12-18T00:00:00Z'
const peer: ModerationConversation = {
  id: 'conversation', kind: 'peer', school_id: 'school', school_name: '海棠大学', low_account_id: 'first', high_account_id: 'second', updated_at: activity,
  participants: [{ principal_id: 'first', kind: 'account', nickname: '林晓', avatar_url: null }, { principal_id: 'second', kind: 'account', nickname: '许知遥', avatar_url: null }],
}
const message = (seq: number, text: string | null, sender_principal_id = 'first', created_at = activity) => ({ id: `message-${seq}`, seq, text, sender_principal_id, created_at })

it('requires a reason and reads the conversation through the selected school scope', async () => {
  vi.mocked(directMessagesApi.moderationList).mockResolvedValue({ items: [peer], next_cursor: null })
  vi.mocked(directMessagesApi.moderationView).mockResolvedValue({ id: peer.id, review_id: 'review', messages: [message(1, '<img src=x>')], next_before_seq: null })
  render(<DirectMessageModeration school="school" />)
  const row = await screen.findByRole('button', { name: /林晓 \/ 许知遥/ })
  expect(row.textContent).not.toContain(peer.id)
  fireEvent.click(row)
  const open = screen.getByRole('button', { name: '记录事由并查阅' }) as HTMLButtonElement
  expect(open.disabled).toBe(true)
  expect(directMessagesApi.moderationView).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('查阅事由'), { target: { value: ' 核查违规报告 ' } })
  fireEvent.click(open)
  await screen.findByText('<img src=x>')
  expect(directMessagesApi.moderationView).toHaveBeenCalledWith('school', 'conversation', { reason: '核查违规报告' }, expect.any(AbortSignal))
  fireEvent.click(screen.getByRole('button', { name: /关闭查阅/ }))
  expect(screen.queryByText('<img src=x>')).toBeNull()
  expect(document.activeElement).toBe(row)
})

it('merges earlier messages in seq order, preserves text on retry, and clears it on authorization loss', async () => {
  const official: ModerationConversation = { ...peer, kind: 'official', school_id: null, school_name: null, high_account_id: null,
    participants: [peer.participants![0], { principal_id: 'official', kind: 'official', nickname: '邻间管理号', avatar_url: null }],
  }
  vi.mocked(directMessagesApi.moderationList).mockResolvedValue({ items: [official], next_cursor: null })
  const page = { id: peer.id, review_id: 'review', participants: official.participants }
  vi.mocked(directMessagesApi.moderationView)
    .mockResolvedValueOnce({ ...page, messages: [message(4, '最新', 'official'), message(3, '较新')], next_before_seq: 3 })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...page, messages: [message(3, '较新'), message(2, null, 'alien', '2026-12-17T00:00:00Z')], next_before_seq: 2 })
    .mockRejectedValueOnce(new ApiError(403, 'forbidden', '权限已撤销'))
  render(<DirectMessageModeration />)
  fireEvent.click(await screen.findByRole('button', { name: /邻间管理号 · 官方/ }))
  fireEvent.change(screen.getByLabelText('查阅事由'), { target: { value: '核查会话' } })
  fireEvent.click(screen.getByRole('button', { name: '记录事由并查阅' }))
  fireEvent.click(await screen.findByRole('button', { name: '查阅更早消息' }))
  expect(screen.getByText('最新')).toBeTruthy()
  fireEvent.click(await screen.findByRole('button', { name: '重试加载更早消息' }))
  await screen.findByText('正文已清理或超过可查阅期限')
  const timeline = within(screen.getByRole('region', { name: '消息时间线' }))
  expect(timeline.getAllByRole('article').map(item => [item.dataset.seq, item.dataset.side])).toEqual([['2', 'unknown'], ['3', 'left'], ['4', 'right']])
  expect(timeline.getByText('2026-12-17')).toBeTruthy()
  expect(directMessagesApi.moderationView).toHaveBeenNthCalledWith(3, undefined, peer.id, { review_id: 'review', before_seq: 3 }, expect.any(AbortSignal))
  fireEvent.click(screen.getByRole('button', { name: '查阅更早消息' }))
  await screen.findByText(/查阅授权已失效/)
  expect(screen.queryByText('最新')).toBeNull()
  expect(screen.queryByRole('button', { name: '查阅更早消息' })).toBeNull()
})

it('aborts an in-flight review on school changes and ignores its late response', async () => {
  vi.mocked(directMessagesApi.moderationList).mockResolvedValue({ items: [peer], next_cursor: null })
  let finish!: (page: ModerationTimeline) => void
  vi.mocked(directMessagesApi.moderationView).mockReturnValue(new Promise(resolve => { finish = resolve }))
  const { rerender } = render(<DirectMessageModeration school="school" />)
  fireEvent.click(await screen.findByRole('button', { name: /林晓 \/ 许知遥/ }))
  fireEvent.change(screen.getByLabelText('查阅事由'), { target: { value: '核查会话' } })
  fireEvent.click(screen.getByRole('button', { name: '记录事由并查阅' }))
  const signal = vi.mocked(directMessagesApi.moderationView).mock.lastCall?.[3]
  rerender(<DirectMessageModeration school="other" />)
  expect(signal?.aborted).toBe(true)
  finish({ id: peer.id, review_id: 'review', messages: [message(1, '晚到正文')], next_before_seq: null })
  await screen.findByRole('button', { name: /林晓 \/ 许知遥/ })
  expect(screen.queryByText('晚到正文')).toBeNull()
  expect(screen.queryByLabelText('查阅事由')).toBeNull()
})

it('applies approved filters to each list page and clears the current review when searching', async () => {
  vi.mocked(directMessagesApi.moderationList).mockResolvedValue({ items: [peer], next_cursor: 'next' })
  render(<DirectMessageModeration school="school" />)
  fireEvent.click(await screen.findByRole('button', { name: /林晓 \/ 许知遥/ }))
  fireEvent.change(screen.getByLabelText('查阅事由'), { target: { value: '当前事由' } })
  fireEvent.change(screen.getByLabelText('参与者昵称'), { target: { value: ' 林晓 ' } })
  fireEvent.change(screen.getByLabelText('参与者账号 ID'), { target: { value: ' first ' } })
  fireEvent.click(screen.getByRole('button', { name: '查询会话' }))
  expect(screen.queryByLabelText('查阅事由')).toBeNull()
  const filters = { participant_keyword: '林晓', account_id: 'first' }
  expect(directMessagesApi.moderationList).toHaveBeenLastCalledWith('school', filters, undefined, expect.any(AbortSignal))
  fireEvent.click(await screen.findByRole('button', { name: '下一页会话' }))
  expect(directMessagesApi.moderationList).toHaveBeenLastCalledWith('school', filters, 'next', expect.any(AbortSignal))
  fireEvent.click(screen.getByRole('button', { name: /重\s*置/ }))
  expect(directMessagesApi.moderationList).toHaveBeenLastCalledWith('school', {}, undefined, expect.any(AbortSignal))
  await screen.findByRole('button', { name: /林晓 \/ 许知遥/ })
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
  cache.setQueryDefaults(grantKey, { gcTime: Infinity })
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
