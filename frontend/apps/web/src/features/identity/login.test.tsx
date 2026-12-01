import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SessionGate } from './session-gate'
import { identity, type User } from './api'
import { client } from './api/contract'

const user: User = {
  id: 'user', username: 'operator', display_name: '运营', platform_admin: false,
  bound_school_id: null, grants: [],
}
const session = { csrf: 'new-csrf', user }
const headers = { 'Content-Type': 'application/vnd.api+json' }
const caches: QueryClient[] = []
const json = (body: unknown, status = 200) => Response.json(body, { status, headers })
const failure = (code: string, status = 401) => json({
  errors: [{ status: String(status), code, title: 'Error', detail: '请重新登录' }],
}, status)
const success = () => json({ data: { type: 'sessions', id: 'current', attributes: session } })

afterEach(() => {
  cleanup()
  caches.splice(0).forEach(cache => cache.clear())
  client.setCsrf('')
  vi.unstubAllGlobals()
})

function mount(login: () => Promise<Response>, restored = false) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  caches.push(cache)
  cache.setQueryData(['session'], restored ? session : null)
  cache.setQueryData(['site-settings', 'public'], { site_name: '林间' })
  const loginRequest = vi.fn(login)
  const fetcher = vi.fn((path: string, options?: RequestInit) => {
    if (path === '/api/v1/auth/admin-login-captchas') return Promise.resolve(json({ data: { type: 'admin-login-captchas', id: 'challenge', attributes: { image_data_url: 'data:image/png;base64,cG5n', expires_at: new Date(Date.now() + 120000).toISOString() } } }))
    if (path === '/api/v1/auth/sessions' && options?.method === 'POST') return loginRequest()
    if (path === '/api/v1/auth/session' && options?.method === 'DELETE') return Promise.resolve(json({ data: null }))
    throw new Error(`Unexpected request: ${path}`)
  })
  vi.stubGlobal('fetch', fetcher)
  render(<QueryClientProvider client={cache}>
    <SessionGate>{() => <p>受保护工作区</p>}</SessionGate>
  </QueryClientProvider>)
  return { cache, loginRequest, fetcher }
}

async function submit(password = 'incorrect-password') {
  await screen.findByRole('img', { name: '登录验证码' })
  fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'operator' } })
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: password } })
  fireEvent.change(screen.getByLabelText('验证码'), { target: { value: 'A7K9' } })
  fireEvent.click(screen.getByRole('button', { name: /^登\s*录$/ }))
}

it.each([
  ['invalid_credentials', 401, '用户名或密码错误'],
  ['user_not_found', 401, '用户不存在'],
  ['account_unavailable', 403, '该账号无法登录，请联系管理员'],
])('renders a persistent accessible login failure for %s', async (code, status, message) => {
  const { cache, loginRequest } = mount(async () => failure(code, status))
  await submit()
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain(message)
  expect(screen.queryByText('登录已失效，请重新登录')).toBeNull()
  expect(screen.queryByText('受保护工作区')).toBeNull()
  expect(cache.getQueryData(['session'])).toBeNull()
  expect(loginRequest).toHaveBeenCalledTimes(1)
  await waitFor(() => expect((screen.getByRole('button', { name: /^登\s*录$/ }) as HTMLButtonElement).disabled).toBe(false))
  expect((screen.getByLabelText('账号') as HTMLInputElement).value).toBe('operator')
})

it('allows retry after failure, clears the old error and notifies once after session and CSRF update', async () => {
  let complete: (response: Response) => void = () => {}
  const { cache, loginRequest, fetcher } = mount(async () => failure('invalid_credentials'))
  await submit()
  expect((await screen.findByRole('alert')).textContent).toContain('用户名或密码错误')
  await waitFor(() => expect((screen.getByRole('button', { name: /^登\s*录$/ }) as HTMLButtonElement).disabled).toBe(false))
  loginRequest.mockImplementation(() => new Promise(resolve => { complete = resolve }))
  cache.setQueryData(['private-data'], ['old-private-data'])
  await submit('correct-password')
  await waitFor(() => expect(loginRequest).toHaveBeenCalledTimes(2))
  expect(screen.queryByText('用户名或密码错误')).toBeNull()
  complete(success())
  expect(await screen.findByText('受保护工作区')).toBeTruthy()
  expect(await screen.findByText('登录成功')).toBeTruthy()
  expect(screen.getAllByText('登录成功')).toHaveLength(1)
  expect(cache.getQueryData(['session'])).toEqual({ id: 'current', ...session })
  expect(cache.getQueryData(['private-data'])).toBeUndefined()
  await identity.logout()
  expect(fetcher).toHaveBeenLastCalledWith('/api/v1/auth/session', expect.objectContaining({
    headers: expect.objectContaining({ 'X-CSRF-Token': 'new-csrf' }),
  }))
})

it('keeps one request in flight for repeated form submissions and restores controls after failure', async () => {
  let complete: (response: Response) => void = () => {}
  const { loginRequest } = mount(() => new Promise(resolve => { complete = resolve }))
  await submit()
  await waitFor(() => expect(loginRequest).toHaveBeenCalledTimes(1))
  const button = screen.getByRole('button', { name: /正在登录/ }) as HTMLButtonElement
  expect(button.disabled).toBe(true)
  expect((screen.getByLabelText('密码') as HTMLInputElement).disabled).toBe(true)
  const form = button.closest('form')!
  fireEvent.submit(form)
  fireEvent.submit(form)
  await waitFor(() => expect(loginRequest).toHaveBeenCalledTimes(1))
  complete(failure('invalid_credentials'))
  expect((await screen.findByRole('alert')).textContent).toContain('用户名或密码错误')
  await waitFor(() => expect((screen.getByRole('button', { name: /^登\s*录$/ }) as HTMLButtonElement).disabled).toBe(false))
})

it('validates empty fields without submitting a login request', async () => {
  const { loginRequest } = mount(async () => success())
  await screen.findByRole('img', { name: '登录验证码' })
  fireEvent.click(screen.getByRole('button', { name: /^登\s*录$/ }))
  expect(await screen.findByText('请填写账号')).toBeTruthy()
  expect(await screen.findByText('请填写密码')).toBeTruthy()
  expect(loginRequest).not.toHaveBeenCalled()
})

it.each([
  ['network', async () => { throw new Error('offline') }, '网络连接异常，请稍后重试'],
  ['server', async () => json({}, 503), '登录服务暂时不可用，请稍后重试'],
  ['rate-limit', async () => failure('rate_limited', 429), '登录尝试过于频繁，请稍后再试'],
  ['origin', async () => failure('forbidden', 403), '登录请求被拒绝，请刷新页面后重试；如仍失败请联系管理员'],
  ['non-json', async () => new Response('bad gateway', { status: 502 }), '登录服务暂时不可用，请稍后重试'],
  ['invalid-document', async () => json({}), '登录失败，请稍后重试'],
])('recovers from a %s failure without misreporting credentials', async (_, response, message) => {
  const { loginRequest } = mount(response)
  await submit()
  expect((await screen.findByRole('alert')).textContent).toContain(message)
  expect(loginRequest).toHaveBeenCalledTimes(1)
  expect((screen.getByLabelText('验证码') as HTMLInputElement).value).toBe('')
})

it('does not notify success when restoring an existing session', () => {
  const { loginRequest, fetcher } = mount(async () => success(), true)
  expect(screen.getByText('受保护工作区')).toBeTruthy()
  expect(screen.queryByText('登录成功')).toBeNull()
  expect(loginRequest).not.toHaveBeenCalled()
  expect(fetcher).not.toHaveBeenCalled()
})
