import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { verifications, type Application } from './api/client'
import { VerificationQueue } from './verification-queue'

vi.mock('./api/client', () => ({ verifications: { list: vi.fn(), detail: vi.fn(), number: vi.fn(), preview: vi.fn(), decide: vi.fn(), schoolList: vi.fn(), schoolDetail: vi.fn(), schoolNumber: vi.fn(), schoolPreview: vi.fn(), schoolDecide: vi.fn() } }))

const application: Application = {
  id: 'application', account_id: 'student', school_id: 'school', school_name: '测试学校', applicant: '测试学生',
  kind: 'student', status: 'pending', revision: 1, submitted_at: '2026-12-16T02:00:00Z', deadline: '2026-12-21T02:00:00Z',
  reason: null, business: null, qualification_id: null, expires_at: null, materials: [{ id: 'proof', purpose: 'student' }],
}

const png = () => Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aT6kAAAAASUVORK5CYII='), character => character.charCodeAt(0)).buffer
const createUrl = vi.fn()
const revoke = vi.fn()

beforeEach(() => {
  createUrl.mockReturnValue('blob:verification-proof')
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createUrl
    static revokeObjectURL = revoke
  })
  vi.mocked(verifications.list).mockResolvedValue({ items: [application], qualifications: [], page: undefined })
  vi.mocked(verifications.detail).mockResolvedValue(application)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

async function openApplication() {
  const client = new QueryClient()
  const tree = (reviewer: string) => <QueryClientProvider client={client}><VerificationQueue reviewer={reviewer} schools={[]} /></QueryClientProvider>
  const view = render(tree('reviewer'))
  fireEvent.click(await screen.findByRole('button', { name: /^查\s*看$/ }))
  await screen.findByRole('dialog')
  return (reviewer: string) => view.rerender(tree(reviewer))
}

it('uses school endpoints and discards a late student number when school changes', async () => {
  const cache = new QueryClient()
  vi.mocked(verifications.schoolList).mockResolvedValue({ items: [application], qualifications: [], page: undefined })
  vi.mocked(verifications.schoolDetail).mockResolvedValue(application)
  let reply!: (value: { student_number: string }) => void
  vi.mocked(verifications.schoolNumber).mockImplementation(() => new Promise(resolve => { reply = resolve }))
  const view = (school: string) => <QueryClientProvider client={cache}><VerificationQueue reviewer="reviewer" school={school} kinds={['student']} /></QueryClientProvider>
  const test = render(view('school'))
  expect(screen.queryByLabelText('学校')).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: /^查\s*看$/ }))
  expect(verifications.schoolDetail).toHaveBeenCalledWith('school', application.id, expect.any(AbortSignal))
  expect(verifications.list).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: '撤销资格' })).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: '查看学号' }))
  const signal = vi.mocked(verifications.schoolNumber).mock.lastCall?.[2]
  test.rerender(view('other-school'))
  expect(signal?.aborted).toBe(true)
  await act(async () => reply({ student_number: '000789' }))
  expect(screen.queryByText('000789')).toBeNull()
  expect(cache.getQueriesData({ queryKey: ['verifications', 'reviewer', 'school'] })).toEqual([])
})

it('moves between certification pages using the shared pagination controls', async () => {
  vi.mocked(verifications.list).mockImplementation(async filters => ({
    items: [application], qualifications: [], page: { number: filters.page, size: 20, has_more: filters.page === 1 },
  }))
  render(<QueryClientProvider client={new QueryClient()}><VerificationQueue reviewer="reviewer" schools={[]} /></QueryClientProvider>)
  const next = await screen.findByRole('button', { name: '下一页认证申请' })
  await waitFor(() => expect(next).toHaveProperty('disabled', false))
  fireEvent.click(next)
  await waitFor(() => expect(verifications.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })))
  expect(await screen.findByText('第 2 页')).toBeTruthy()
})

it('clears displayed proof and student number when refreshing after a stale decision', async () => {
  vi.mocked(verifications.detail)
    .mockResolvedValueOnce(application)
    .mockResolvedValueOnce({ ...application, status: 'rejected', revision: 2, reason: '审核超时', materials: [] })
  vi.mocked(verifications.number).mockResolvedValue({ student_number: '000789' })
  vi.mocked(verifications.preview).mockResolvedValue(png())
  vi.mocked(verifications.decide).mockRejectedValue(new Error('版本冲突'))

  await openApplication()
  fireEvent.click(await screen.findByRole('button', { name: '查看学号' }))
  await screen.findByText('000789')
  fireEvent.click(screen.getByRole('button', { name: '学生证明' }))
  fireEvent.load(await screen.findByAltText('学生证明'))
  fireEvent.click(screen.getByRole('button', { name: /^通\s*过$/ }))
  fireEvent.click(await screen.findByRole('button', { name: '刷新详情' }))
  await screen.findByText(/审核超时/)

  expect(verifications.decide).toHaveBeenCalledWith(application, 'approved', '')
  expect(screen.queryByText('000789')).toBeNull()
  expect(screen.queryByAltText('学生证明')).toBeNull()
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:verification-proof'))
})

it.each([
  { bytes: new ArrayBuffer(0), message: '材料图片响应为空' },
  { bytes: new TextEncoder().encode('<html>登录</html>').buffer, message: '材料图片格式无效' },
])('rejects invalid responses and retries the same material', async ({ bytes, message }) => {
  vi.mocked(verifications.preview).mockResolvedValueOnce(bytes).mockResolvedValueOnce(png())
  await openApplication()
  fireEvent.click(await screen.findByRole('button', { name: '学生证明' }))
  await screen.findByText(message, { exact: false })
  expect(createUrl).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '重试预览' }))
  const image = await screen.findByAltText('学生证明')
  expect(screen.getByText('正在加载材料…')).toBeTruthy()
  fireEvent.load(image)
  await waitFor(() => expect(screen.queryByText('正在加载材料…')).toBeNull())
})

it('reports decoding failures and refreshes details when a material is unavailable', async () => {
  vi.mocked(verifications.preview).mockResolvedValueOnce(png()).mockRejectedValueOnce({ status: 404 })
  vi.mocked(verifications.detail).mockResolvedValueOnce(application)
    .mockResolvedValueOnce({ ...application, status: 'approved', materials: [] })
  await openApplication()
  fireEvent.click(await screen.findByRole('button', { name: '学生证明' }))
  fireEvent.error(await screen.findByAltText('学生证明'))
  await screen.findByText(/材料图片无法显示/)
  expect(screen.queryByAltText('学生证明')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试预览' }))
  fireEvent.click(await screen.findByRole('button', { name: '刷新详情' }))
  await screen.findByText('审核已结束，材料已不可查看')
  expect(screen.queryByRole('button', { name: '学生证明' })).toBeNull()
  expect(revoke).toHaveBeenCalledWith('blob:verification-proof')
})

it('aborts late requests when switching merchant materials and clears previews on reviewer change', async () => {
  const merchant: Application = { ...application, kind: 'merchant', materials: [
    { id: 'license', purpose: 'license' }, { id: 'portrait', purpose: 'portrait' }, { id: 'emblem', purpose: 'emblem' },
  ] }
  vi.mocked(verifications.detail).mockResolvedValue(merchant)
  let resolveLate!: (bytes: ArrayBuffer) => void
  const late = new Promise<ArrayBuffer>(resolve => { resolveLate = resolve })
  vi.mocked(verifications.preview).mockResolvedValueOnce(png()).mockReturnValueOnce(late).mockResolvedValueOnce(png())
  const changeReviewer = await openApplication()
  fireEvent.click(await screen.findByRole('button', { name: '营业执照' }))
  fireEvent.load(await screen.findByAltText('营业执照'))
  fireEvent.click(screen.getByRole('button', { name: '身份证人像面' }))
  expect(screen.queryByAltText('营业执照')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '身份证国徽面' }))
  expect(vi.mocked(verifications.preview).mock.calls[1]?.[2]?.aborted).toBe(true)
  await screen.findByAltText('身份证国徽面')
  await act(async () => resolveLate(png()))
  expect(createUrl).toHaveBeenCalledTimes(2)
  changeReviewer('other-reviewer')
  expect(screen.queryByAltText('身份证国徽面')).toBeNull()
  expect(revoke).toHaveBeenCalledTimes(2)
})
