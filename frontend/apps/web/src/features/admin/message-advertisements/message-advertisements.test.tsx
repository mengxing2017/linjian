import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { URL as NodeURL } from 'node:url'
import { messageAdvertisements, type MessageAdvertisement, type AdvertisementRevision } from './api'
import { SchoolMessageAdvertisement } from './school-message-advertisement'
import { AdvertisementReviewDetail } from './platform-message-advertisement-reviews'

vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  messageAdvertisements: { current: vi.fn(), history: vi.fn(), create: vi.fn(), saveDraft: vi.fn(), submit: vi.fn(), withdraw: vi.fn(), remove: vi.fn(), detail: vi.fn(), decide: vi.fn(), removePlatform: vi.fn(), list: vi.fn() },
}))

function fixture(): MessageAdvertisement {
  const document = JSON.parse(readFileSync(new NodeURL('../../../../../../../api-contract/fixtures/message-advertisement-current.json', import.meta.url), 'utf8'))
  return { id: document.data.id, ...document.data.attributes }
}
function pending(): AdvertisementRevision {
  const config = fixture()
  const candidate: AdvertisementRevision = { ...config.current_revision!, id: 'candidate', content: '【广告】候选新文案', status: 'pending', number: '2', version: '2', config_version: '5', decision: null }
  return { ...candidate, configuration: { ...config, version: '5', candidate } }
}
function openEditor(name = '编辑文案') {
  fireEvent.click(screen.getByRole('button', { name }))
  return screen.getByRole<HTMLTextAreaElement>('textbox', { name: '广告文案' })
}
function switchTo(name: string) {
  fireEvent.click(screen.getByRole('tab', { name }))
}
beforeEach(() => {
  vi.mocked(messageAdvertisements.current).mockResolvedValue(fixture())
  vi.mocked(messageAdvertisements.history).mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } })
  vi.mocked(messageAdvertisements.detail).mockResolvedValue(pending())
})
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('confirms draft saving without claiming that the advertisement has been approved', async () => {
  const config = pending().configuration!
  const saved: MessageAdvertisement = { ...config, candidate: { ...config.candidate!, status: 'draft', content: '【广告】新草稿' } }
  vi.mocked(messageAdvertisements.create).mockResolvedValue(saved)
  vi.mocked(messageAdvertisements.current).mockResolvedValue(null)
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByRole('button', { name: '新建文案' })
  fireEvent.change(openEditor('新建文案'), { target: { value: '【广告】新草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await screen.findByText('广告草稿已保存')
  expect(screen.queryByText('广告审核已通过')).toBeNull()
  expect(messageAdvertisements.create).toHaveBeenCalledWith('school-a', '【广告】新草稿')
  expect(messageAdvertisements.submit).not.toHaveBeenCalled()
  vi.mocked(messageAdvertisements.submit).mockResolvedValue(pending().configuration!)
  fireEvent.click(screen.getByRole('button', { name: '提交平台审核' }))
  await screen.findByText('广告已提交平台审核')
  expect(messageAdvertisements.submit).toHaveBeenCalledWith('school-a', saved, saved.candidate)
})

it('confirms the platform decision before closing its detail', async () => {
  const done = vi.fn()
  render(<AdvertisementReviewDetail revision="candidate" onClose={vi.fn()} onDone={done} />)
  await screen.findByText('【广告】候选新文案')
  fireEvent.click(screen.getByRole('button', { name: '通过审核' }))
  await screen.findByText('广告审核已通过')
  expect(done).toHaveBeenCalledTimes(1)
  expect(messageAdvertisements.decide).toHaveBeenCalledTimes(1)
})

it('keeps school read-only access separate from management', async () => {
  render(<SchoolMessageAdvertisement school="school-a" canManage={false} />)
  await screen.findByText('通过时间：2026-11-24 08:00:00')
  expect(screen.queryByRole('textbox', { name: '广告文案' })).toBeNull()
  expect(screen.queryByRole('button', { name: '编辑文案' })).toBeNull()
  expect(screen.queryByRole('button', { name: '保存草稿' })).toBeNull()
  expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull()
  switchTo('修订与审核')
  await waitFor(() => expect(messageAdvertisements.history).toHaveBeenCalled())
  switchTo('最近采用')
  await screen.findByText('当前广告暂无采用记录')
  expect(messageAdvertisements.create).not.toHaveBeenCalled()
})

it('shows the approved version while a different candidate waits for platform review', async () => {
  vi.mocked(messageAdvertisements.current).mockResolvedValue(pending().configuration!)
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByText(/待平台审核/)
  expect(screen.getByText('【广告】本校打印服务')).toBeTruthy()
  expect(screen.getByText('【广告】候选新文案')).toBeTruthy()
  expect(screen.queryByRole('textbox', { name: '广告文案' })).toBeNull()
  expect(screen.queryByRole('button', { name: /编辑/ })).toBeNull()
  expect(screen.queryByRole('button', { name: '提交平台审核' })).toBeNull()
})

it('preserves edited text on conflict and requires explicit reload before manual retry', async () => {
  vi.mocked(messageAdvertisements.saveDraft).mockRejectedValue(Object.assign(new Error('版本冲突'), { status: 409 }))
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByText('通过时间：2026-11-24 08:00:00')
  fireEvent.change(openEditor(), { target: { value: '【广告】保留输入' } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await screen.findByText('数据已变化，当前文案已保留。请重新加载并核对，再手动保存或提交。')
  expect((screen.getByLabelText('广告文案') as HTMLTextAreaElement).value).toBe('【广告】保留输入')
  expect(messageAdvertisements.saveDraft).toHaveBeenCalledTimes(1)
  const updated = { ...fixture(), version: '6' }
  vi.mocked(messageAdvertisements.current).mockResolvedValue(updated)
  fireEvent.click(screen.getByRole('button', { name: '重新加载并核对' }))
  await waitFor(() => expect((screen.getByRole('button', { name: '保存草稿' }) as HTMLButtonElement).disabled).toBe(false))
  expect(messageAdvertisements.saveDraft).toHaveBeenCalledTimes(1)
  expect((screen.getByLabelText('广告文案') as HTMLTextAreaElement).value).toBe('【广告】保留输入')
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  await waitFor(() => expect(messageAdvertisements.saveDraft).toHaveBeenLastCalledWith('school-a', updated, '【广告】保留输入'))
})

it.each([
  ['被其他配置替换', { ...fixture(), id: 'replacement' }, /广告配置已更换或删除/],
  ['已删除', null, /广告配置已更换或删除/],
  ['已进入审核', pending().configuration!, /最新候选已进入审核/],
] as const)('keeps conflicted text copyable but blocks saving after the configuration %s', async (_name, latest, warning) => {
  vi.mocked(messageAdvertisements.current).mockResolvedValueOnce(fixture()).mockResolvedValueOnce(latest)
  vi.mocked(messageAdvertisements.saveDraft).mockRejectedValue(Object.assign(new Error('版本冲突'), { status: 409 }))
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByRole('button', { name: '编辑文案' })
  const input = openEditor()
  fireEvent.change(input, { target: { value: '保留但不能覆盖' } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  fireEvent.click(await screen.findByRole('button', { name: '重新加载并核对' }))
  await screen.findByText(warning)
  expect(input.value).toBe('保留但不能覆盖')
  expect(input.readOnly).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存草稿' }).disabled).toBe(true)
  expect(messageAdvertisements.saveDraft).toHaveBeenCalledTimes(1)
  expect(messageAdvertisements.create).not.toHaveBeenCalled()
})

it('isolates late reads after changing schools', async () => {
  let resolve!: (value: MessageAdvertisement) => void
  vi.mocked(messageAdvertisements.current).mockReturnValueOnce(new Promise(done => { resolve = done })).mockResolvedValueOnce(null)
  const view = render(<SchoolMessageAdvertisement school="school-a" canManage />)
  const signal = vi.mocked(messageAdvertisements.current).mock.calls[0][1]!
  view.rerender(<SchoolMessageAdvertisement school="school-b" canManage />)
  await screen.findByText('暂无已通过广告，原消息正常推送')
  await act(async () => resolve(fixture()))
  await waitFor(() => expect(signal.aborted).toBe(true))
  expect(openEditor('新建文案').value).toBe('')
})

it('does not let a completed old-school mutation clear the next school form', async () => {
  let resolve!: (value: MessageAdvertisement) => void
  vi.mocked(messageAdvertisements.saveDraft).mockReturnValue(new Promise(done => { resolve = done }))
  const view = render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByText('通过时间：2026-11-24 08:00:00')
  fireEvent.change(openEditor(), { target: { value: '【广告】旧校修改' } })
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }))
  vi.mocked(messageAdvertisements.current).mockResolvedValueOnce(null)
  view.rerender(<SchoolMessageAdvertisement school="school-b" canManage />)
  await screen.findByText('暂无已通过广告，原消息正常推送')
  fireEvent.change(openEditor('新建文案'), { target: { value: '【广告】新校输入' } })
  await act(async () => resolve(fixture()))
  await waitFor(() => expect((screen.getByLabelText('广告文案') as HTMLTextAreaElement).value).toBe('【广告】新校输入'))
  expect(screen.queryByText('广告草稿已保存')).toBeNull()
})

it('loads history on demand, retries locally, and opens the selected page revision', async () => {
  const first = fixture().current_revision!
  const rejected: AdvertisementRevision = { ...first, id: 'older', number: '0', status: 'rejected', decision: { ...first.decision!, decision: 'reject', reason: '请补充活动主办方' } }
  vi.mocked(messageAdvertisements.history)
    .mockRejectedValueOnce(new Error('历史暂不可用'))
    .mockResolvedValueOnce({ items: [first], page: { number: 1, size: 1, has_more: true } })
    .mockResolvedValueOnce({ items: [rejected], page: { number: 2, size: 1, has_more: false } })
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByText('通过时间：2026-11-24 08:00:00')
  expect(messageAdvertisements.history).not.toHaveBeenCalled()
  expect(screen.queryByRole('textbox', { name: '广告文案' })).toBeNull()
  switchTo('修订与审核')
  await screen.findByText(/历史暂不可用/)
  fireEvent.click(screen.getByRole('button', { name: '重试读取历史' }))
  await screen.findByRole('button', { name: '查看全文 修订 1' })
  fireEvent.click(screen.getByRole('button', { name: '下一页广告修订' }))
  fireEvent.click(await screen.findByRole('button', { name: '查看全文 修订 0' }))
  const detail = screen.getByRole('dialog', { name: '修订 0 全文' })
  expect(within(detail).getByText(/请补充活动主办方/)).toBeTruthy()
  expect(messageAdvertisements.history).toHaveBeenLastCalledWith('school-a', fixture().id, 2, expect.any(AbortSignal))
  expect(messageAdvertisements.current).toHaveBeenCalledTimes(1)
})

it('refreshes usage when opened and does not display stale records after a failed refresh', async () => {
  const config = { ...fixture(), recent_usage: [
    { event_id: 'event-a', result: 'applied' as const, revision_id: fixture().current_revision!.id, base_length: 62, final_length: 74, frozen_at: '2026-12-13T06:00:30.175614+00:00' },
    { event_id: 'event-b', result: 'message_budget_exceeded' as const, revision_id: null, base_length: 195, final_length: 195, frozen_at: '2026-11-24T11:00:00Z' },
    { event_id: 'event-c', result: 'no_approved_advertisement' as const, revision_id: null, base_length: 90, final_length: 90, frozen_at: '2026-11-24T12:00:00Z' },
  ] }
  vi.mocked(messageAdvertisements.current).mockResolvedValueOnce(fixture()).mockResolvedValueOnce(config).mockRejectedValueOnce(new Error('刷新失败'))
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByText('通过时间：2026-11-24 08:00:00')
  switchTo('最近采用')
  await screen.findByText('已追加')
  expect(screen.getByText('2026-12-13 14:00:30')).toBeTruthy()
  expect(screen.queryByText('2026-12-13T06:00:30.175614+00:00')).toBeNull()
  expect(screen.getByText('消息剩余字数不足，未追加广告')).toBeTruthy()
  expect(screen.getByText('无已通过广告')).toBeTruthy()
  expect(screen.getByText(/非送达回执/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '刷新记录' }))
  await screen.findByText(/刷新失败/)
  expect(screen.queryByText('event-a')).toBeNull()
  expect(messageAdvertisements.history).not.toHaveBeenCalled()
})

it('requires confirmation before deleting and clears the current configuration', async () => {
  vi.mocked(messageAdvertisements.remove).mockResolvedValue({ ...fixture(), deleted_at: '2026-11-25T00:00:00Z' })
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  const more = await screen.findByRole('button', { name: '更多操作' })
  fireEvent.click(more)
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除本校广告' }))
  const confirmation = await screen.findByRole('dialog', { name: '删除本校广告？' })
  expect(within(confirmation).getByText(/已冻结或已受理消息不会撤回/)).toBeTruthy()
  expect(messageAdvertisements.remove).not.toHaveBeenCalled()
  fireEvent.click(within(confirmation).getByRole('button', { name: /取\s*消/ }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(messageAdvertisements.remove).not.toHaveBeenCalled()
  fireEvent.click(more)
  fireEvent.click(await screen.findByRole('menuitem', { name: '删除本校广告' }))
  fireEvent.click(await screen.findByRole('button', { name: '确认删除' }))
  await screen.findByRole('button', { name: '新建文案' })
  expect(messageAdvertisements.remove).toHaveBeenCalledWith('school-a', fixture())
  switchTo('修订与审核')
  expect(screen.getByText('暂无当前广告配置，无法查看修订历史')).toBeTruthy()
  expect(messageAdvertisements.history).not.toHaveBeenCalled()
})

it('counts Unicode scalars, previews a blank line, and confirms discarding unsaved text', async () => {
  render(<SchoolMessageAdvertisement school="school-a" canManage />)
  await screen.findByRole('button', { name: '编辑文案' })
  const input = openEditor()
  fireEvent.change(input, { target: { value: '🎉'.repeat(51) } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存草稿' }).disabled).toBe(true)
  fireEvent.change(input, { target: { value: '甲\n乙' } })
  expect(screen.getByText('广告文案不能包含换行或控制字符')).toBeTruthy()
  fireEvent.change(input, { target: { value: '校🎉' } })
  expect(screen.getByText(/2 \/ 50/)).toBeTruthy()
  expect(screen.getByLabelText('消息尾部示意').textContent).toBe('原有完整消息（示例）\n\n校🎉')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '继续编辑' })).toBeNull())
  expect(input.value).toBe('校🎉')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }))
  await waitFor(() => expect(screen.queryByRole('textbox', { name: '广告文案' })).toBeNull())
  expect(messageAdvertisements.saveDraft).not.toHaveBeenCalled()
})

it('keeps review conflicts visible without silently approving a new version', async () => {
  vi.mocked(messageAdvertisements.decide).mockRejectedValue(Object.assign(new Error('审核冲突'), { status: 409 }))
  render(<AdvertisementReviewDetail revision="candidate" onClose={vi.fn()} onDone={vi.fn()} />)
  await screen.findByText('【广告】候选新文案')
  fireEvent.change(screen.getByLabelText('广告审核或下架说明'), { target: { value: '已阅读全文' } })
  fireEvent.click(screen.getByRole('button', { name: '通过审核' }))
  await screen.findByText('修订已变化，说明已保留；重新加载全文并核对后才能继续审核。')
  expect((screen.getByRole('button', { name: '通过审核' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByLabelText('广告审核或下架说明') as HTMLTextAreaElement).value).toBe('已阅读全文')
  expect(messageAdvertisements.decide).toHaveBeenCalledTimes(1)
})

it('requires reasons for rejection and platform removal', async () => {
  render(<AdvertisementReviewDetail revision="candidate" onClose={vi.fn()} onDone={vi.fn()} />)
  await screen.findByText('【广告】候选新文案')
  expect((screen.getByRole('button', { name: '驳回广告' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: '强制下架' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('广告审核或下架说明'), { target: { value: '请修改' } })
  fireEvent.click(screen.getByRole('button', { name: '驳回广告' }))
  await waitFor(() => expect(messageAdvertisements.decide).toHaveBeenCalledWith(pending(), 'reject', '请修改'))
})
