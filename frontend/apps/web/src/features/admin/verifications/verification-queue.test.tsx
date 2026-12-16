import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, expect, it, vi } from 'vitest'
import { verifications, type Application } from './api/client'
import { VerificationQueue } from './verification-queue'

vi.mock('./api/client', () => ({ verifications: { list: vi.fn(), detail: vi.fn(), number: vi.fn(), preview: vi.fn(), decide: vi.fn() } }))

const application: Application = {
  id: 'application', account_id: 'student', school_id: 'school', school_name: '测试学校', applicant: '测试学生',
  kind: 'student', status: 'pending', revision: 1, submitted_at: '2026-12-16T02:00:00Z', deadline: '2026-12-21T02:00:00Z',
  reason: null, business: null, qualification_id: null, expires_at: null, materials: [{ id: 'proof', purpose: 'student' }],
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('clears displayed proof and student number when refreshing after a stale decision', async () => {
  const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:verification-proof'
    static revokeObjectURL = revoke
  })
  vi.mocked(verifications.list).mockResolvedValue({ items: [application], qualifications: [], page: undefined })
  vi.mocked(verifications.detail)
    .mockResolvedValueOnce(application)
    .mockResolvedValueOnce({ ...application, status: 'rejected', revision: 2, reason: '审核超时', materials: [] })
  vi.mocked(verifications.number).mockResolvedValue({ student_number: '000789' })
  vi.mocked(verifications.preview).mockResolvedValue(new ArrayBuffer(0))
  vi.mocked(verifications.decide).mockRejectedValue(new Error('版本冲突'))

  render(<QueryClientProvider client={new QueryClient()}><VerificationQueue reviewer="reviewer" schools={[]} /></QueryClientProvider>)
  fireEvent.click(await screen.findByRole('button', { name: /^查\s*看$/ }))
  fireEvent.click(await screen.findByRole('button', { name: '查看学号' }))
  await screen.findByText('000789')
  fireEvent.click(screen.getByRole('button', { name: '学生证明' }))
  await screen.findByAltText('认证材料')
  fireEvent.click(screen.getByRole('button', { name: /^通\s*过$/ }))
  fireEvent.click(await screen.findByRole('button', { name: '刷新详情' }))
  await screen.findByText(/审核超时/)

  expect(verifications.decide).toHaveBeenCalledWith(application, 'approved', '')
  expect(screen.queryByText('000789')).toBeNull()
  expect(screen.queryByAltText('认证材料')).toBeNull()
  await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:verification-proof'))
})
