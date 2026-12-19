import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { UnsavedChangesContext } from '../../../shared/unsaved-changes'
import { PermissionFixture } from '../../../test/permissions'
import { selectOption } from '../../../test/select-option'
import { hotRankingApi as api, type HotRankingRecommendation, type HotRankingSettings } from './api'
import { HotRankingRecommendations } from './hot-ranking'
import { HotRankingConfiguration } from './hot-ranking-settings'

vi.mock('./api', () => ({ hotRankingApi: {
  settings: vi.fn(), saveSettings: vi.fn(), recommendations: vi.fn(), preview: vi.fn(), previewDraft: vi.fn(),
  candidates: vi.fn(), saveRecommendation: vi.fn(), withdraw: vi.fn(),
} }))

const configured: HotRankingSettings = { week_enabled: true, month_enabled: false, week_limit: 10, month_limit: 10, default_period: 'week', revision: 3 }
const read = 'operation.hot-ranking.read'
const manage = 'operation.hot-ranking.manage'
const record: HotRankingRecommendation = {
  id: 'rec', school_id: 'school', post_id: 'post', post_excerpt: '帖子正文摘要', period: 'week', priority: 1, status: 'active', reason: '校园活动',
  starts_at: '2099-12-16T09:00:00Z', ends_at: '2099-12-20T10:00:00Z', revision: 4, termination: null, terminated_at: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.mocked(api.settings).mockResolvedValue(configured)
  vi.mocked(api.saveSettings).mockImplementation(async (_school, input) => ({ ...input, revision: input.revision + 1 }))
  vi.mocked(api.recommendations).mockResolvedValue({ items: [] })
  const preview = { period: 'week' as const, at: '2026-12-16T09:00:00Z', observed_at: '2026-12-16T09:00:00Z', items: [], conflicts: [], available_slots: 2, position: null }
  vi.mocked(api.preview).mockResolvedValue(preview)
  vi.mocked(api.previewDraft).mockResolvedValue(preview)
})

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function show(page: ReactElement, grants = [read, manage], setUnsaved = vi.fn()) {
  render(<MemoryRouter><PermissionFixture role="operator" grants={grants}>
    <UnsavedChangesContext.Provider value={setUnsaved}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        {page}
      </QueryClientProvider>
    </UnsavedChangesContext.Provider>
  </PermissionFixture></MemoryRouter>)
}

it('loads read-only settings without loading recommendations or preview until opened', async () => {
  show(<HotRankingConfiguration school="reader-school" />, [read])
  expect((await screen.findByRole<HTMLButtonElement>('switch', { name: '启用月榜' })).disabled).toBe(true)
  expect(screen.queryByRole('heading')).toBeNull()
  expect(screen.queryByRole('button', { name: '发布配置' })).toBeNull()
  expect(api.recommendations).not.toHaveBeenCalled()
  expect(api.preview).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '榜单预览' }))
  expect(await screen.findByText('本周期暂无上榜帖子')).toBeTruthy()
  expect(api.preview).toHaveBeenCalledWith('reader-school', 'week', undefined, expect.any(AbortSignal))
  expect(api.previewDraft).not.toHaveBeenCalled()
  expect(screen.getByText(/2026-12-16 17:00:00/)).toBeTruthy()
})

it('previews a configuration draft in Beijing time and publishes its revision', async () => {
  const setUnsaved = vi.fn()
  show(<HotRankingConfiguration school="school" />, [read, manage], setUnsaved)
  const monthToggle = await screen.findByRole('switch', { name: '启用月榜' })
  const monthLimit = screen.getByRole('spinbutton', { name: '月榜展示条数' })
  expect(monthLimit.closest('.hot-ranking-inline-field')?.querySelector('.required-label-mark')).toBeNull()
  fireEvent.click(monthToggle)
  expect(monthLimit.getAttribute('aria-required')).toBe('true')
  expect(monthLimit.closest('.hot-ranking-inline-field')?.querySelector('.required-label-tail')?.textContent).toBe('数')
  expect(setUnsaved).toHaveBeenLastCalledWith(true)
  expect(api.previewDraft).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: '榜单预览' }))
  expect(await screen.findByText('未发布配置预览')).toBeTruthy()
  await waitFor(() => expect(api.previewDraft).toHaveBeenCalledWith('school', expect.objectContaining({ settings: expect.objectContaining({ month_enabled: true }) }), expect.any(AbortSignal)))
  fireEvent.change(screen.getByLabelText('模拟时间（北京时间）'), { target: { value: '2026-12-17T10:00' } })
  expect(screen.queryByText(/数据基准/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '刷新预览' }))
  await waitFor(() => expect(api.previewDraft).toHaveBeenLastCalledWith('school', expect.objectContaining({ at: '2026-12-17T02:00:00.000Z' }), expect.any(AbortSignal)))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /close/i }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: '发布配置' }))
  await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith('school', expect.objectContaining({ month_enabled: true, default_period: 'week', revision: 3 })))
  await waitFor(() => expect(setUnsaved).toHaveBeenLastCalledWith(false))
})

it('requires the operator to review and reapply edits after a settings version conflict', async () => {
  vi.mocked(api.settings).mockResolvedValueOnce(configured).mockResolvedValue({ ...configured, week_limit: 14, revision: 8 })
  vi.mocked(api.saveSettings).mockRejectedValueOnce(Object.assign(new Error('配置版本已变化'), { status: 409 }))
  show(<HotRankingConfiguration school="school" />)
  fireEvent.click(await screen.findByRole('switch', { name: '启用月榜' }))
  fireEvent.click(screen.getByRole('button', { name: '发布配置' }))
  fireEvent.click(await screen.findByRole('button', { name: '加载最新版本' }))
  await waitFor(() => expect(screen.getByRole('switch', { name: '启用月榜' }).getAttribute('aria-checked')).toBe('false'))
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: '周榜展示条数' }).value).toBe('14')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '发布配置' }).disabled).toBe(true)
  expect(api.saveSettings).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('switch', { name: '启用月榜' }))
  fireEvent.click(screen.getByRole('button', { name: '发布配置' }))
  await waitFor(() => expect(api.saveSettings).toHaveBeenLastCalledWith('school', expect.objectContaining({ revision: 8, week_limit: 14 })))
})

it('loads only recommendation records for read-only users', async () => {
  show(<HotRankingRecommendations school="school" />, [read])
  expect(await screen.findByText('暂无推荐记录')).toBeTruthy()
  expect(api.recommendations).toHaveBeenCalledWith('school', 'week', 1, undefined, expect.any(AbortSignal))
  expect(api.settings).not.toHaveBeenCalled()
  expect(api.preview).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { name: '新增推荐' })).toBeNull()
})

it('shows post excerpts and recommendation reasons without exposing post IDs', async () => {
  vi.mocked(api.recommendations).mockResolvedValue({ items: [record, { ...record, id: 'other', post_id: 'other-post', post_excerpt: null }] })
  show(<HotRankingRecommendations school="school" />, [read])
  expect(await screen.findByText('帖子正文摘要')).toBeTruthy()
  expect(screen.getByRole('link', { name: '帖子正文摘要' }).getAttribute('href')).toBe('/community/school/posts/post')
  expect(screen.getAllByRole('link')).toHaveLength(1)
  expect(screen.getAllByText('校园活动')).toHaveLength(2)
  expect(screen.getByText('帖子内容不可用')).toBeTruthy()
  expect(screen.getAllByRole('columnheader')[0].textContent).toBe('帖子内容')
  expect(screen.queryByText('帖子 ID')).toBeNull()
  expect(screen.queryByText(record.post_id)).toBeNull()
})

it('opens the original post from the recommendation excerpt for read-only users', async () => {
  vi.mocked(api.recommendations).mockResolvedValue({ items: [record] })
  function CurrentLocation() {
    return <span data-testid="location">{useLocation().pathname}</span>
  }
  show(<><HotRankingRecommendations school="school" /><CurrentLocation /></>, [read])
  fireEvent.click(await screen.findByRole('link', { name: '帖子正文摘要' }))
  expect(screen.getByTestId('location').textContent).toBe('/community/school/posts/post')
})

it('resets pagination when switching period and preserves a new recommendation after closing preview', async () => {
  vi.mocked(api.recommendations).mockResolvedValueOnce({ items: [], page: { number: 1, size: 20, has_more: true } })
  vi.mocked(api.candidates)
    .mockResolvedValueOnce({ items: [{ id: 'other', title: '校园公告', eligible: true, reason: null }] })
    .mockResolvedValue({ items: [{ id: 'post', title: '校园活动', eligible: true, reason: null }] })
  vi.mocked(api.saveRecommendation).mockResolvedValue(record)
  show(<HotRankingRecommendations school="school" />)
  fireEvent.click(await screen.findByRole('button', { name: '下一页热榜推荐' }))
  await waitFor(() => expect(api.recommendations).toHaveBeenLastCalledWith('school', 'week', 2, undefined, expect.any(AbortSignal)))
  await selectOption(screen.getByRole('combobox', { name: '榜单周期' }), '月榜')
  await waitFor(() => expect(api.recommendations).toHaveBeenLastCalledWith('school', 'month', 1, undefined, expect.any(AbortSignal)))

  fireEvent.click(screen.getByRole('button', { name: '新增推荐' }))
  const search = screen.getByRole('combobox', { name: '推荐帖子' })
  const start = screen.getByLabelText('开始时间（北京时间）', { exact: false })
  const end = screen.getByLabelText(/结束时间（北京时间）/)
  const priority = screen.getByRole('spinbutton', { name: '推荐顺序（数字越小越靠前）' })
  const reason = screen.getByRole('textbox', { name: '推荐理由' })
  for (const field of [search, end, priority, reason]) {
    expect(field.getAttribute('aria-required')).toBe('true')
    expect(field.closest('.hot-ranking-drawer-field')?.querySelector('.required-label-mark')).not.toBeNull()
  }
  expect(start.hasAttribute('aria-required')).toBe(false)
  expect(start.closest('label')?.querySelector('.required-label-mark')).toBeNull()
  fireEvent.mouseDown(search)
  fireEvent.change(search, { target: { value: '校园' } })
  await screen.findByText('校园公告', { selector: '.ant-select-item-option-content' })
  fireEvent.change(search, { target: { value: '校园活动' } })
  expect(screen.queryByText('校园公告', { selector: '.ant-select-item-option-content' })).toBeNull()
  fireEvent.click(await screen.findByText('校园活动', { selector: '.ant-select-item-option-content' }))
  expect(api.candidates).toHaveBeenLastCalledWith('school', '校园活动', expect.any(AbortSignal))
  fireEvent.change(start, { target: { value: '2099-12-17T10:00' } })
  fireEvent.change(end, { target: { value: '2099-12-18T10:00' } })
  fireEvent.change(reason, { target: { value: '活动报名' } })
  fireEvent.click(screen.getByRole('button', { name: '预览效果' }))
  await waitFor(() => expect(api.previewDraft).toHaveBeenCalledWith('school', expect.objectContaining({ period: 'month', at: '2099-12-17T02:00:00.000Z' }), expect.any(AbortSignal)))
  const preview = await screen.findByText('推荐预览')
  fireEvent.click(within(preview.closest('[role=dialog]') as HTMLElement).getByRole('button', { name: /close/i }))
  await waitFor(() => expect(screen.queryByText('推荐预览')).toBeNull())
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '推荐理由' }).value).toBe('活动报名')
  fireEvent.click(screen.getByRole('button', { name: '保存推荐' }))
  await waitFor(() => expect(api.saveRecommendation).toHaveBeenCalledWith('school', expect.objectContaining({ period: 'month', post_id: 'post', ends_at: '2099-12-18T02:00:00.000Z' }), undefined))
})

it('reloads the latest recommendation fields after a version conflict and withdraws the latest revision', async () => {
  const latest = { ...record, reason: '新的推荐理由', revision: 8 }
  vi.mocked(api.recommendations).mockResolvedValueOnce({ items: [record] }).mockResolvedValue({ items: [latest] })
  vi.mocked(api.saveRecommendation).mockRejectedValueOnce(Object.assign(new Error('推荐版本已变化'), { status: 409 })).mockResolvedValue(latest)
  show(<HotRankingRecommendations school="school" />)
  fireEvent.click(await screen.findByRole('button', { name: '编辑' }))
  const reason = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '推荐理由' })
  fireEvent.change(reason, { target: { value: '草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '保存推荐' }))
  fireEvent.click(await screen.findByRole('button', { name: '加载最新版本' }))
  await waitFor(() => expect(reason.value).toBe('新的推荐理由'))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存推荐' }).disabled).toBe(true)
  fireEvent.change(reason, { target: { value: '确认后的新理由' } })
  fireEvent.click(screen.getByRole('button', { name: '保存推荐' }))
  await waitFor(() => expect(api.saveRecommendation).toHaveBeenLastCalledWith('school', expect.objectContaining({ revision: 8, starts_at: record.starts_at }), 'rec'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(await screen.findByRole('button', { name: '撤下' }))
  const confirmation = within(await screen.findByRole('dialog'))
  expect(confirmation.getByText('撤下这条推荐？')).toBeTruthy()
  fireEvent.click(confirmation.getByRole('button', { name: /撤\s*下/ }))
  await waitFor(() => expect(api.withdraw).toHaveBeenCalledWith('school', 'rec', 8))
})
