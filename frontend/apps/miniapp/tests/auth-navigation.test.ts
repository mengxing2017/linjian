import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { redirectToLogin } from '../src/app/auth-navigation'

beforeEach(() => {
  vi.stubGlobal('getCurrentPages', () => [{ route: 'pages/index/index' }])
  vi.stubGlobal('uni', { reLaunch: vi.fn().mockResolvedValue(undefined) })
})
afterEach(() => vi.unstubAllGlobals())

it('coalesces concurrent redirects and clears the business stack', async () => {
  const first = redirectToLogin()
  expect(redirectToLogin()).toBe(first)
  await first
  expect(uni.reLaunch).toHaveBeenCalledExactlyOnceWith({ url: '/pages/user/login' })
})

it('does not navigate from the canonical login page', async () => {
  vi.stubGlobal('getCurrentPages', () => [{ route: 'pages/user/login' }])
  await redirectToLogin()
  expect(uni.reLaunch).not.toHaveBeenCalled()
})

it('releases a failed redirect so the user can retry', async () => {
  vi.mocked(uni.reLaunch).mockRejectedValueOnce(new Error('navigation failed'))
  await expect(redirectToLogin()).rejects.toThrow('navigation failed')
  await redirectToLogin()
  expect(uni.reLaunch).toHaveBeenCalledTimes(2)
})
