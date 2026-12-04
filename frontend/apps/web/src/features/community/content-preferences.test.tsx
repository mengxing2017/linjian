import { useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { communityApi } from './api'
import { HiddenContent, maskPreference, useContentPreferences } from './content-preferences'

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
    <p>{preferences.failure('post', 'p')}</p>
  </>
}
function Host({ school = 's' }: { school?: string }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }))
  return <QueryClientProvider client={client}><Entry school={school} /></QueryClientProvider>
}

it('folds a post after confirmation and supports restoring in place', async () => {
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await screen.findByText('该帖子已被你屏蔽')
  expect(screen.queryByText('帖子正文')).toBeNull()
  await waitFor(() => expect(screen.getByRole('button', { name: '取消屏蔽' })).toHaveProperty('disabled', false))
  expect(communityApi.setContentPreference).toHaveBeenCalledWith('s', 'post', 'p', true)
  fireEvent.click(screen.getByRole('button', { name: '取消屏蔽' }))
  await screen.findByText('帖子正文')
  expect(communityApi.setContentPreference).toHaveBeenLastCalledWith('s', 'post', 'p', false)
})

it('reconciles a disconnected write and does not send an opposite write automatically', async () => {
  vi.mocked(communityApi.setContentPreference).mockRejectedValueOnce(Object.assign(new Error('连接中断'), { status: 0 }))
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
  await screen.findByText('操作失败：提交失败')
  expect(screen.getByText('帖子正文')).toBeTruthy()
  const reset = vi.spyOn(QueryClient.prototype, 'resetQueries').mockResolvedValue(undefined)
  vi.mocked(communityApi.setContentPreference).mockRejectedValueOnce({ status: 404 })
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await waitFor(() => expect(reset).toHaveBeenCalledWith({ queryKey: ['business', 's'] }))
  reset.mockRestore()
})

it('does not carry a late write result into a different school', async () => {
  let finish!: () => void
  vi.mocked(communityApi.setContentPreference).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const view = render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await waitFor(() => expect(communityApi.setContentPreference).toHaveBeenCalledOnce())
  view.rerender(<Host school="other" />)
  await act(async () => finish())
  expect(screen.getByText('帖子正文')).toBeTruthy()
  expect(screen.queryByText('该帖子已被你屏蔽')).toBeNull()
})

it('redacts cached content and direct quotes without retaining a body snapshot', () => {
  const post = { id: 'p', school_id: 's', author_id: 'a', author_name: '同学', content: '敏感正文', images: ['image'], like_count: 9 }
  expect(maskPreference({ items: [post] }, 's', 'post', 'p')).toEqual({ items: [{
    id: 'p', school_id: 's', author_id: 'a', author_name: '同学', author_avatar_url: null, author_avatar_version: null,
    state: 'personally_hidden', target_type: 'post', target_id: 'p',
  }] })
  const comments = [{ id: 'c', school_id: 's', post_id: 'p', root_id: 'c', parent_id: null, author_id: 'a', author_name: '同学', content: '敏感评论' },
    { id: 'reply', reply_context: { state: 'available', id: 'c', excerpt: '敏感评论', author_name: '同学' } }]
  expect(JSON.stringify(maskPreference(comments, 's', 'comment', 'c'))).not.toContain('敏感')
  expect(maskPreference(post, 'other', 'post', 'p')).toEqual(post)
})

it('uses an unconfirmed placeholder and retries the original action after a lost response', async () => {
  vi.mocked(communityApi.setContentPreference).mockRejectedValueOnce({ status: 0 })
  vi.mocked(communityApi.contentPreference).mockRejectedValueOnce({ status: 503 })
  render(<Host />)
  fireEvent.click(screen.getByRole('button', { name: '屏蔽' }))
  await screen.findByText('屏蔽结果待确认')
  expect(screen.queryByText('帖子正文')).toBeNull()
  expect(screen.queryByRole('button', { name: '取消屏蔽' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试核对' }))
  await screen.findByText('该帖子已被你屏蔽')
  expect(communityApi.setContentPreference).toHaveBeenLastCalledWith('s', 'post', 'p', true)
})
