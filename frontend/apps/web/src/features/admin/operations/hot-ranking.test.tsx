import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PermissionFixture } from '../../../test/permissions'
import { hotRankingApi as api } from './api'
import { HotRankingManagement } from './hot-ranking'

vi.mock('./api', () => ({ hotRankingApi: {
  settings: vi.fn(), saveSettings: vi.fn(), recommendations: vi.fn(), preview: vi.fn(), previewDraft: vi.fn(),
} }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.mocked(api.settings).mockResolvedValue({ week_enabled: true, month_enabled: false, week_limit: 10, month_limit: 10, default_period: 'week', revision: 3 })
  vi.mocked(api.recommendations).mockResolvedValue({ items: [] })
  vi.mocked(api.preview).mockResolvedValue({ period: 'week', at: '2026-12-16T09:00:00Z', observed_at: '2026-12-16T09:00:00Z', items: [], conflicts: [], available_slots: 2, position: null })
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function show(grants: string[]) {
  render(<PermissionFixture role="operator" grants={grants}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HotRankingManagement school="school" schoolName="测试学校" />
    </QueryClientProvider>
  </PermissionFixture>)
}

it('keeps the board preview available to read-only school operators', async () => {
  show(['operation.hot-ranking.read'])
  expect(await screen.findByText('本周期暂无上榜帖子')).toBeTruthy()
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '启用月榜' }).disabled).toBe(true)
  expect(screen.queryByRole('button', { name: '发布配置' })).toBeNull()
  expect(screen.queryByRole('button', { name: '推荐帖子' })).toBeNull()
})

it('publishes an explicit school setting and preserves its revision', async () => {
  show(['operation.hot-ranking.read', 'operation.hot-ranking.manage'])
  fireEvent.click(await screen.findByRole('checkbox', { name: '启用月榜' }))
  fireEvent.click(screen.getByRole('button', { name: '发布配置' }))
  await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith('school', expect.objectContaining({ month_enabled: true, default_period: 'week', revision: 3 })))
})
