import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SchoolChanges } from './school-changes'
import { DocumentPreview } from './document-preview'
import { schoolChanges, type SchoolChangeRequest } from './api'
import { formatLocalDateTime } from '../../../shared/format-date'

vi.mock('./api', () => ({ schoolChanges: { list: vi.fn(), detail: vi.fn(), document: vi.fn(), approve: vi.fn(), reject: vi.fn() } }))
const request: SchoolChangeRequest = {
  id: 'request', account_id: 'student', from_school_id: 'from', from_school_name: '原学校', to_school_id: 'to', to_school_name: '目标学校', status: 'pending', revision: 3,
  submitted_at: '2026-11-21T00:00:00Z', review_due_at: '2026-11-22T00:00:00Z', closed_at: null, reviewed_at: null, reviewed_by: null, consent_version: 'test-v1',
  personal_data_purged: false, declared_student_name: '测试申请人', declared_student_number: null, reason: '升学', result_reason: null, result_reason_code: null,
  documents: [{ id: 'document', mime: 'image/png', available: true }], blocked_reasons: [],
  student_relationship: 'new_student',
}
afterEach(() => { cleanup(); vi.resetAllMocks() })

it('confirms approval even when refreshing removes the request from the pending queue', async () => {
  await mount()
  vi.mocked(schoolChanges.approve).mockResolvedValue({ ...request, status: 'approved' })
  vi.mocked(schoolChanges.list).mockResolvedValue({ items: [], page: { number: 1, size: 30, has_more: false } })
  fireEvent.change(screen.getByLabelText('审核结论或驳回原因'), { target: { value: '已核验' } })
  fireEvent.click(screen.getByRole('button', { name: '批准并换校' }))
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }))
  await screen.findByText('申请已批准，学校归属已变更')
  await waitFor(() => expect(screen.queryByLabelText('审核结论或驳回原因')).toBeNull())
  expect(schoolChanges.approve).toHaveBeenCalledTimes(1)
})
async function mount(overrides: Partial<SchoolChangeRequest> = {}, reviewerId = 'reviewer', accountId?: string) {
  vi.mocked(schoolChanges.list).mockResolvedValue({ items: [request], page: { number: 1, size: 30, has_more: false } })
  vi.mocked(schoolChanges.detail).mockResolvedValue({ ...request, ...overrides })
  render(<SchoolChanges reviewerId={reviewerId} accountId={accountId} />)
  fireEvent.click(await screen.findByRole('button', { name: '查看申请' }))
  await screen.findByText('测试申请人')
}
it('keeps personal details out of the list and disables self-review', async () => {
  vi.mocked(schoolChanges.list).mockResolvedValue(queue([request]))
  vi.mocked(schoolChanges.detail).mockResolvedValue(request)
  render(<SchoolChanges reviewerId="student" />)
  const open = await screen.findByRole('button', { name: '查看申请' })
  expect(screen.queryByText('测试申请人')).toBeNull()
  fireEvent.click(open)
  expect(await screen.findByText(formatLocalDateTime(request.review_due_at))).toBeTruthy()
  expect(screen.getByText('不能审核本人申请')).toBeTruthy()
  expect((screen.getByRole('button', { name: '批准并换校' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: /驳\s*回/ }) as HTMLButtonElement).disabled).toBe(true)
  expect(schoolChanges.document).not.toHaveBeenCalled()
})
it('blocks approval on role conflicts even with a written conclusion', async () => {
  await mount({ blocked_reasons: ['role_conflict'] })
  fireEvent.change(screen.getByLabelText('审核结论或驳回原因'), { target: { value: '已核验目标学校' } })
  expect((screen.getByRole('button', { name: '批准并换校' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: /驳\s*回/ }) as HTMLButtonElement).disabled).toBe(false)
})
it('drops stale review details after a version conflict rather than replaying the action', async () => {
  await mount()
  vi.mocked(schoolChanges.approve).mockRejectedValue(Object.assign(new Error('版本冲突，请刷新'), { status: 409 }))
  fireEvent.change(screen.getByLabelText('审核结论或驳回原因'), { target: { value: '确认有效' } })
  fireEvent.click(screen.getByRole('button', { name: '批准并换校' }))
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }))
  await screen.findByText('版本冲突，请刷新')
  expect(schoolChanges.approve).toHaveBeenCalledWith(request, '确认有效')
  expect(screen.queryByLabelText('审核结论或驳回原因')).toBeNull()
  expect(schoolChanges.approve).toHaveBeenCalledTimes(1)
})
it('revokes private preview URLs on unmount and aborts the binary request', async () => {
  const create = vi.fn().mockReturnValue('blob:private-school-document'), revoke = vi.fn()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
  vi.mocked(schoolChanges.document).mockResolvedValue(new ArrayBuffer(4))
  const view = render(<DocumentPreview request="request" document="document" />)
  await waitFor(() => expect(create).toHaveBeenCalledOnce())
  const signal = vi.mocked(schoolChanges.document).mock.calls[0][2]!
  view.unmount()
  expect(revoke).toHaveBeenCalledWith('blob:private-school-document')
  expect(signal.aborted).toBe(true)
})
it('shows loading until image decode and retries a broken material with a new request', async () => {
  const create = vi.fn().mockReturnValueOnce('blob:bad').mockReturnValueOnce('blob:ready'), revoke = vi.fn()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: create })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke })
  vi.mocked(schoolChanges.document).mockResolvedValue(new ArrayBuffer(4))
  render(<DocumentPreview request="request" document="document" />)
  const image = await screen.findByAltText('本次换校的目标学校学生证明')
  expect(screen.getByRole('status').textContent).toContain('正在加载证明材料')
  fireEvent.error(image)
  fireEvent.click(screen.getByRole('button', { name: '重试预览' }))
  const replacement = await screen.findByAltText('本次换校的目标学校学生证明')
  expect(replacement.getAttribute('src')).toBe('blob:ready')
  fireEvent.load(replacement)
  expect(screen.queryByRole('status')).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:bad')
  expect(schoolChanges.document).toHaveBeenCalledTimes(2)
})

it('does not submit a confirmation after its request detail has been closed', async () => {
  await mount()
  fireEvent.change(screen.getByLabelText('审核结论或驳回原因'), { target: { value: '确认有效' } })
  fireEvent.click(screen.getByRole('button', { name: '批准并换校' }))
  const confirm = await screen.findByRole('button', { name: 'OK' })
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }))
  fireEvent.click(confirm)
  await waitFor(() => expect(screen.queryByRole('button', { name: 'OK' })).toBeNull())
  expect(schoolChanges.approve).not.toHaveBeenCalled()
})
it('scopes the related-request queue to the account selected in user management', async () => {
  await mount({}, 'reviewer', 'student')
  expect(schoolChanges.list).toHaveBeenCalledWith(expect.objectContaining({ account_id: 'student' }), expect.any(AbortSignal))
  expect(screen.getByText(/当前仅查看账号 student/)).toBeTruthy()
})
it('shows automatic rejection as a system decision without offering review actions', async () => {
  await mount({ status: 'rejected', result_reason_code: 'review_timeout', result_reason: '超期未审核，自动驳回' })
  expect(screen.getByText(/系统因超期未审核自动驳回/)).toBeTruthy()
  expect(screen.getByText('新生')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '批准并换校' })).toBeNull()
})

function queue(items: SchoolChangeRequest[] = [], number = 1, has_more = false) {
  return { items, page: { number, size: 30, has_more } }
}

it('keeps the queue free of persistent filter guidance and general review rules', async () => {
  vi.mocked(schoolChanges.list).mockResolvedValue(queue([request]))
  render(<SchoolChanges reviewerId="reviewer" />)
  await screen.findByRole('button', { name: '查看申请' })
  expect(screen.queryByText('审核规则')).toBeNull()
  expect(screen.queryByText(/按浏览器本地日期筛选|留空表示不限/)).toBeNull()
  expect(schoolChanges.list).toHaveBeenCalledTimes(1)
})

it('applies date bounds only on submit or reset and refreshes the applied dates', async () => {
  vi.mocked(schoolChanges.list).mockResolvedValue(queue([request]))
  render(<SchoolChanges reviewerId="reviewer" accountId="student" />)
  await screen.findByRole('button', { name: '查看申请' })
  const startDate = screen.getByRole('textbox', { name: '提交起始日' })
  const endDate = screen.getByRole('textbox', { name: '提交截止日' })
  function setDate(input: HTMLElement, value: string) {
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 })
  }
  setDate(startDate, '2026-11-22')
  setDate(endDate, '2026-11-21')
  fireEvent.click(screen.getByRole('button', { name: /查\s*询/ }))
  expect(screen.getByText('提交截止日不能早于提交起始日。')).toBeTruthy()
  expect(document.activeElement).toBe(endDate)
  expect(schoolChanges.list).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: '查看申请' })).toBeTruthy()

  setDate(endDate, '2026-11-22')
  fireEvent.click(screen.getByRole('button', { name: /查\s*询/ }))
  const dates = { created_from: new Date('2026-11-22T00:00:00').toISOString(), created_to: new Date('2026-11-22T23:59:59.999').toISOString() }
  await waitFor(() => expect(schoolChanges.list).toHaveBeenNthCalledWith(2, expect.objectContaining(dates), expect.any(AbortSignal)))
  fireEvent.click(screen.getAllByRole('button', { name: '清除' })[0])
  expect((startDate as HTMLInputElement).value).toBe('')
  fireEvent.click(screen.getByRole('button', { name: '刷新列表' }))
  await waitFor(() => expect(schoolChanges.list).toHaveBeenNthCalledWith(3, expect.objectContaining(dates), expect.any(AbortSignal)))
  fireEvent.click(screen.getByRole('button', { name: /重\s*置/ }))
  await waitFor(() => expect(schoolChanges.list).toHaveBeenNthCalledWith(4, { status: 'pending', account_id: 'student', page: 1, created_from: undefined, created_to: undefined }, expect.any(AbortSignal)))
  await screen.findByRole('button', { name: '查看申请' })
})

it('ignores a superseded list response even if its transport resolves after cancellation', async () => {
  let resolveFirst!: (result: ReturnType<typeof queue>) => void
  vi.mocked(schoolChanges.list).mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve })).mockResolvedValue(queue([request]))
  render(<SchoolChanges reviewerId="reviewer" />)
  fireEvent.click(screen.getByRole('button', { name: /查\s*询/ }))
  await screen.findByRole('button', { name: '查看申请' })
  expect(vi.mocked(schoolChanges.list).mock.calls[0][1]?.aborted).toBe(true)
  await act(async () => resolveFirst(queue()))
  expect(screen.getByRole('button', { name: '查看申请' })).toBeTruthy()
})

it('backtracks an empty pending page after a decision and reports refresh failures separately', async () => {
  vi.mocked(schoolChanges.list).mockResolvedValueOnce(queue([request], 1, true)).mockResolvedValueOnce(queue([request], 2))
    .mockResolvedValueOnce(queue([], 2)).mockRejectedValueOnce(new Error('暂时无法刷新'))
  vi.mocked(schoolChanges.detail).mockResolvedValue(request)
  vi.mocked(schoolChanges.approve).mockResolvedValue({ ...request, status: 'approved' })
  render(<SchoolChanges reviewerId="reviewer" />)
  fireEvent.click(await screen.findByRole('button', { name: '下一页换校申请' }).then(async button => {
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    return button
  }))
  fireEvent.click(await screen.findByRole('button', { name: '查看申请' }))
  fireEvent.change(await screen.findByLabelText('审核结论或驳回原因'), { target: { value: '  已核验  ' } })
  fireEvent.click(screen.getByRole('button', { name: '批准并换校' }))
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }))
  expect(await screen.findByText('申请已批准，学校归属已变更')).toBeTruthy()
  expect(await screen.findByText('暂时无法刷新')).toBeTruthy()
  expect(vi.mocked(schoolChanges.list).mock.calls.map(([filters]) => filters?.page)).toEqual([1, 2, 2, 1])
  expect(schoolChanges.approve).toHaveBeenCalledWith(request, '已核验')
  expect(schoolChanges.approve).toHaveBeenCalledTimes(1)
})

it('retries detail errors in the drawer and cancels an in-flight detail on close', async () => {
  vi.mocked(schoolChanges.list).mockResolvedValue(queue([request]))
  let resolveDetail!: (result: SchoolChangeRequest) => void
  vi.mocked(schoolChanges.detail).mockRejectedValueOnce(new Error('详情暂不可用')).mockReturnValueOnce(new Promise(resolve => { resolveDetail = resolve }))
  render(<SchoolChanges reviewerId="reviewer" />)
  const trigger = await screen.findByRole('button', { name: '查看申请' })
  fireEvent.click(trigger)
  expect(await screen.findByText('详情暂不可用')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重试详情' }))
  expect(screen.getByRole('status', { name: '正在读取申请详情' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '关闭详情' }))
  expect(vi.mocked(schoolChanges.detail).mock.calls[1][2]?.aborted).toBe(true)
  await act(async () => resolveDetail(request))
  await waitFor(() => expect(document.activeElement).toBe(trigger))
  expect(screen.queryByText('测试申请人')).toBeNull()
})
