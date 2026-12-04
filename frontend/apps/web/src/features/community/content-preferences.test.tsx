import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { communityApi } from './api'
import { ContentPreferenceList, HiddenContent, useContentPreferences } from './content-preferences'

vi.mock('./api', async original => ({
  ...await original<typeof import('./api')>(),
  communityApi: { setContentPreference: vi.fn(), contentPreference: vi.fn(), contentPreferences: vi.fn() },
}))
afterEach(() => { cleanup(); vi.resetAllMocks() })
beforeEach(() => {
  vi.mocked(communityApi.setContentPreference).mockResolvedValue(undefined)
  vi.mocked(communityApi.contentPreferences).mockResolvedValue({ items: [], page: undefined })
})
function Entry({ school = 's' }: { school?: string }) {
  const preferences = useContentPreferences(school, 'u')
  return <>
    {preferences.hidden('post', 'p') ? <HiddenContent type="post" id="p" preferences={preferences} /> : <p>帖子正文</p>}
    <button onClick={() => void preferences.set('post', 'p', true)}>屏蔽</button>
    <p>{preferences.error}</p>
  </>
}
function Host({ school = 's', list = false }: { school?: string; list?: boolean }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  return <QueryClientProvider client={client}>{list ? <ContentPreferenceList school={school} userId="u" /> : <Entry school={school} />}</QueryClientProvider>
}

it('masks a post immediately and supports explicit undo after completion', async () => {
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await screen.findByText('你已屏蔽此帖子')
  expect(screen.queryByText('帖子正文')).toBeNull()
  await waitFor(() => expect(screen.getByRole('button', { name: '取消不喜欢' })).toHaveProperty('disabled', false))
  expect(communityApi.setContentPreference).toHaveBeenCalledWith('s', 'post', 'p', true)
  fireEvent.click(screen.getByRole('button', { name: '取消不喜欢' }))
  await screen.findByText('帖子正文')
  expect(communityApi.setContentPreference).toHaveBeenLastCalledWith('s', 'post', 'p', false)
})

it('reconciles a disconnected write and does not send an opposite write automatically', async () => {
  vi.mocked(communityApi.setContentPreference).mockRejectedValueOnce(new Error('连接中断'))
  vi.mocked(communityApi.contentPreference).mockResolvedValueOnce({ id: 'p', school_id: 's', target_type: 'post', target_id: 'p', disliked: true })
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await waitFor(() => expect(communityApi.contentPreference).toHaveBeenCalledWith('s', 'post', 'p'))
  expect(screen.queryByText('帖子正文')).toBeNull()
  expect(communityApi.setContentPreference).toHaveBeenCalledTimes(1)
})

it('rolls back only when reconciliation confirms that hiding failed', async () => {
  vi.mocked(communityApi.setContentPreference).mockRejectedValueOnce(new Error('提交失败'))
  vi.mocked(communityApi.contentPreference).mockResolvedValueOnce({ id: 'p', school_id: 's', target_type: 'post', target_id: 'p', disliked: false })
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await screen.findByText('操作未确认：提交失败')
  expect(screen.getByText('帖子正文')).toBeTruthy()
})

it('does not carry a late write result into a different school', async () => {
  let finish!: () => void
  vi.mocked(communityApi.setContentPreference).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const view = render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await screen.findByText('你已屏蔽此帖子')
  view.rerender(<Host school="other" />)
  await act(async () => finish())
  expect(screen.getByText('帖子正文')).toBeTruthy()
  expect(screen.queryByText('你已屏蔽此帖子')).toBeNull()
})

it('offers lasting recovery for unavailable content without returning its text', async () => {
  vi.mocked(communityApi.contentPreferences).mockResolvedValue({ items: [{ id: 'preference', school_id: 's', target_type: 'post', target_id: 'p', disliked: true, available: false }], page: undefined })
  render(<Host list />)
  await screen.findByText('内容已不可用')
  fireEvent.click(screen.getByRole('button', { name: '取消不喜欢' }))
  await waitFor(() => expect(communityApi.setContentPreference).toHaveBeenCalledWith('s', 'post', 'p', false))
  expect(screen.queryByText('帖子正文')).toBeNull()
})

it('synchronizes undo from the lasting recovery page with an already masked post', async () => {
  vi.mocked(communityApi.contentPreferences).mockResolvedValue({ items: [{ id: 'preference', school_id: 's', target_type: 'post', target_id: 'p', disliked: true }], page: undefined })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><Entry /><ContentPreferenceList school="s" userId="u" /></QueryClientProvider>)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await screen.findByText('你已屏蔽此帖子')
  await waitFor(() => expect(screen.getAllByRole('button', { name: '取消不喜欢' })[0]).toHaveProperty('disabled', false))
  const undo = screen.getAllByRole('button', { name: '取消不喜欢' }).at(-1)!
  fireEvent.click(undo)
  await screen.findByText('帖子正文')
})
