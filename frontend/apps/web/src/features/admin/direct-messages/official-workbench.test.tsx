import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { OfficialWorkbench } from './official-workbench'
import { directMessagesApi } from './api'
vi.mock('./api', () => ({
  normalizeMessageText: (value: string) => value.trim(),
  directMessagesApi: { agent: vi.fn(), officialList: vi.fn(), officialMessages: vi.fn(), officialStart: vi.fn(), officialSend: vi.fn(), officialRead: vi.fn(), setAgent: vi.fn(), reports: vi.fn(), evidence: vi.fn(), resolve: vi.fn() },
}))
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.restoreAllMocks() })
const admin = '00000000-0000-4000-8000-000000000201'
const target = '00000000-0000-4000-8000-000000000202'
function authorize(contact = true) {
  vi.mocked(directMessagesApi.agent).mockResolvedValue({ id: admin, can_contact: contact, can_review: false })
  vi.mocked(directMessagesApi.officialList).mockResolvedValue({ items: [], next_cursor: null })
}
it('keeps default-disabled agents out of official queues and message bodies', async () => {
  authorize(false)
  render(<OfficialWorkbench adminId={admin} sendingEnabled />)
  await screen.findByText('当前账号未获管理号接待授权，无法读取或发送官方私信')
  expect(directMessagesApi.officialList).not.toHaveBeenCalled()
  expect(directMessagesApi.officialMessages).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('官方私信正文')).toBeNull()
})
it('clears drafts and internal basis when the first-contact target changes', async () => {
  authorize()
  render(<OfficialWorkbench adminId={admin} targetAccount={target} sendingEnabled />)
  const draft = await screen.findByLabelText('官方私信正文')
  fireEvent.change(draft, { target: { value: '只发送给原目标' } })
  fireEvent.change(screen.getByLabelText('首次联系内部依据'), { target: { value: '原工单' } })
  fireEvent.change(screen.getByLabelText('目标用户账号 ID'), { target: { value: 'another-user' } })
  expect((screen.getByLabelText('官方私信正文') as HTMLTextAreaElement).value).toBe('')
  expect((screen.getByLabelText('首次联系内部依据') as HTMLTextAreaElement).value).toBe('')
})
it('retries uncertain first contacts with the same identity, text and internal basis', async () => {
  authorize()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.mocked(directMessagesApi.officialStart).mockRejectedValue(new Error('网络中断'))
  render(<OfficialWorkbench adminId={admin} targetAccount={target} sendingEnabled />)
  fireEvent.change(await screen.findByLabelText('官方私信正文'), { target: { value: '你好' } })
  fireEvent.change(screen.getByLabelText('首次联系内部依据'), { target: { value: '工单001' } })
  fireEvent.click(screen.getByRole('button', { name: /发送官方私信/ }))
  await screen.findByText('发送结果未确认')
  const first = vi.mocked(directMessagesApi.officialStart).mock.calls[0][0]
  fireEvent.change(screen.getByLabelText('首次联系内部依据'), { target: { value: '不可误用的新依据' } })
  fireEvent.click(screen.getByRole('button', { name: /原发送标识重试/ }))
  await waitFor(() => expect(directMessagesApi.officialStart).toHaveBeenCalledTimes(2))
  expect(vi.mocked(directMessagesApi.officialStart).mock.calls[1][0]).toEqual(first)
})
