import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SignIn } from './sign-in'
import { ApiError } from './api'
import { captchaResponse } from '../../test/admin-captcha'

const caches: QueryClient[] = []
afterEach(() => { cleanup(); caches.splice(0).forEach(cache => cache.clear()); vi.unstubAllGlobals() })

function mount(fetcher = vi.fn().mockResolvedValue(captchaResponse()), onLogin = vi.fn().mockResolvedValue(undefined), busy = false) {
  vi.stubGlobal('fetch', fetcher)
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  cache.setQueryData(['site-settings', 'public'], { site_name: '林间' })
  caches.push(cache)
  const view = render(<QueryClientProvider client={cache}><SignIn error="" busy={busy} onLogin={onLogin} /></QueryClientProvider>)
  return { fetcher, onLogin, ...view }
}

function fill(code = 'a7k9') {
  fireEvent.change(screen.getByLabelText('账号'), { target: { value: 'operator' } })
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'password' } })
  fireEvent.change(screen.getByLabelText('验证码'), { target: { value: code } })
  fireEvent.click(screen.getByRole('button', { name: /^登\s*录$/ }))
}

it('blocks login while loading and validates four characters before snapshotting the challenge', async () => {
  let resolve: (response: Response) => void = () => {}
  const { onLogin } = mount(vi.fn(() => new Promise<Response>(complete => { resolve = complete })))
  expect((screen.getByRole('button', { name: /^登\s*录$/ }) as HTMLButtonElement).disabled).toBe(true)
  resolve(captchaResponse('first'))
  await screen.findByRole('img', { name: '登录验证码' })
  fill('ABC')
  expect(await screen.findByText('请输入图片中的四位字符', { selector: '.ant-form-item-explain-error' })).toBeTruthy()
  expect(onLogin).not.toHaveBeenCalled()
  fill()
  await waitFor(() => expect(onLogin).toHaveBeenCalledWith({ username: 'operator', password: 'password', captcha_id: 'first', captcha_code: 'A7K9' }))
})

it('clears the answer on refresh and ignores an older response arriving last', async () => {
  const { fetcher, onLogin } = mount()
  await screen.findByRole('img', { name: '登录验证码' })
  fireEvent.change(screen.getByLabelText('验证码'), { target: { value: 'A7K9' } })
  let older: (response: Response) => void = () => {}
  let newer: (response: Response) => void = () => {}
  fetcher.mockImplementationOnce(() => new Promise<Response>(resolve => { older = resolve }))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { newer = resolve }))
  fireEvent.click(screen.getByRole('button', { name: '刷新登录验证码' }))
  expect((screen.getByLabelText('验证码') as HTMLInputElement).value).toBe('')
  fireEvent.click(screen.getByRole('button', { name: '重新获取验证码' }))
  newer(captchaResponse('newer'))
  expect((await screen.findByRole('img', { name: '登录验证码' })).getAttribute('src')).toContain(btoa('newer'))
  older(captchaResponse('older'))
  fill()
  await waitFor(() => expect(onLogin).toHaveBeenCalledWith(expect.objectContaining({ captcha_id: 'newer' })))
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('expires without automatically requesting more images', async () => {
  const { fetcher, onLogin } = mount(vi.fn().mockResolvedValue(captchaResponse('short-lived', 350)))
  await screen.findByRole('img', { name: '登录验证码' })
  expect(await screen.findByText('验证码已过期，请重新获取')).toBeTruthy()
  expect((screen.getByRole('button', { name: /^登\s*录$/ }) as HTMLButtonElement).disabled).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(onLogin).not.toHaveBeenCalled()
})

it('refreshes after a business failure and does not reuse the old answer', async () => {
  const { fetcher, onLogin } = mount(undefined, vi.fn().mockRejectedValue(new ApiError(422, 'captcha_invalid', '验证码错误')))
  await screen.findByRole('img', { name: '登录验证码' })
  fetcher.mockResolvedValue(captchaResponse('replacement'))
  fill()
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect((screen.getByLabelText('验证码') as HTMLInputElement).value).toBe('')
  expect(onLogin).toHaveBeenCalledTimes(1)
  expect((await screen.findByRole('img', { name: '登录验证码' })).getAttribute('src')).toContain(btoa('replacement'))
})

it('honors a login Retry-After without fetching a new challenge immediately', async () => {
  const { fetcher } = mount(undefined, vi.fn().mockRejectedValue(new ApiError(429, 'rate_limited', '限流', { retry_after: 3 })))
  await screen.findByRole('img', { name: '登录验证码' })
  fill()
  const retry = await screen.findByRole('button', { name: '3 秒后重试' })
  expect((retry as HTMLButtonElement).disabled).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('img', { name: '登录验证码' })).toBeNull()
})

it('allows manual recovery after an image network failure without login', async () => {
  const { fetcher, onLogin } = mount(vi.fn().mockRejectedValue(new Error('offline')))
  expect(await screen.findByText('验证码加载失败，请重新获取')).toBeTruthy()
  expect((screen.getByRole('button', { name: /^登\s*录$/ }) as HTMLButtonElement).disabled).toBe(true)
  fetcher.mockResolvedValue(captchaResponse('recovered'))
  fireEvent.click(screen.getByRole('button', { name: '重新获取验证码' }))
  await screen.findByRole('img', { name: '登录验证码' })
  expect(onLogin).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('disables image refresh and input while a login is pending', async () => {
  mount(undefined, undefined, true)
  await screen.findByRole('img', { name: '登录验证码' })
  expect((screen.getByRole('button', { name: '刷新登录验证码' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: '换一张' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByLabelText('验证码') as HTMLInputElement).disabled).toBe(true)
})

it('honors an image endpoint Retry-After and does not poll it automatically', async () => {
  const { fetcher } = mount(vi.fn().mockResolvedValue(Response.json({ errors: [{ code: 'rate_limited', detail: '限流' }] }, { status: 429, headers: { 'Retry-After': '8' } })))
  expect((await screen.findByRole('button', { name: '8 秒后重试' }) as HTMLButtonElement).disabled).toBe(true)
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('img', { name: '登录验证码' })).toBeNull()
})

it('requires a manually refreshed challenge after a login service failure', async () => {
  const { fetcher } = mount(undefined, vi.fn().mockRejectedValue(new ApiError(503, 'unavailable', '服务不可用')))
  await screen.findByRole('img', { name: '登录验证码' })
  fill()
  expect(await screen.findByText('请重新获取验证码后再试')).toBeTruthy()
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect((screen.getByRole('button', { name: /^登\s*录$/ }) as HTMLButtonElement).disabled).toBe(true)
  fetcher.mockResolvedValue(captchaResponse('replacement'))
  fireEvent.click(screen.getByRole('button', { name: '重新获取验证码' }))
  await screen.findByRole('img', { name: '登录验证码' })
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect((screen.getByLabelText('账号') as HTMLInputElement).value).toBe('operator')
})
