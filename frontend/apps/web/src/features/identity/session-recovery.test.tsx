import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SessionGate } from './session-gate'

const headers = { 'Content-Type': 'application/vnd.api+json' }
const clients: QueryClient[] = []
afterEach(() => {
  cleanup()
  clients.splice(0).forEach(client => client.clear())
  vi.unstubAllGlobals()
})

it('keeps protected content and captcha requests behind session verification and recovers from a gateway failure', async () => {
  let complete: (response: Response) => void = () => {}
  const fetcher = vi.fn((path: string) => {
    if (path === '/api/v1/auth/session') return new Promise<Response>(resolve => { complete = resolve })
    if (path === '/api/v1/auth/admin-login-captchas') return Promise.resolve(Response.json({
      data: { type: 'admin-login-captchas', id: 'challenge', attributes: {
        image_data_url: 'data:image/png;base64,cG5n', expires_at: new Date(Date.now() + 120000).toISOString(),
      } },
    }, { headers }))
    throw new Error(`Unexpected request: ${path}`)
  })
  vi.stubGlobal('fetch', fetcher)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  clients.push(client)
  render(<QueryClientProvider client={client}>
    <SessionGate>{() => <p>受保护工作区</p>}</SessionGate>
  </QueryClientProvider>)

  expect(screen.getByRole('status').textContent).toContain('正在确认登录状态')
  expect(fetcher).toHaveBeenCalledTimes(1)
  complete(new Response('Bad Gateway', { status: 502 }))
  expect(await screen.findByText('登录状态查询失败')).toBeTruthy()
  expect(screen.queryByText('登录工作空间')).toBeNull()
  expect(screen.queryByText('受保护工作区')).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: /^重\s*试$/ }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  complete(Response.json({ errors: [{ status: '401', code: 'unauthorized', detail: '未登录' }] }, { status: 401, headers }))
  expect(await screen.findByRole('heading', { name: '登录工作空间' })).toBeTruthy()
  expect(await screen.findByRole('img', { name: '登录验证码' })).toBeTruthy()
  expect(screen.queryByText('受保护工作区')).toBeNull()
})
