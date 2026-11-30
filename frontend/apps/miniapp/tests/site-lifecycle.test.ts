import { afterEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const api = vi.hoisted(() => ({ public: vi.fn() }))
vi.mock('../src/features/site/api', () => ({ siteSettingsApi: api, siteSettingsOrigin: () => 'https://api.linjian.test' }))

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('uses one foreground timer and stops refreshing while hidden', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const empty = JSON.parse(readFileSync(new URL('../../../../api-contract/fixtures/site-settings-public-empty.json', import.meta.url), 'utf8')).data.attributes
  api.public.mockResolvedValue(empty)
  vi.stubGlobal('uni', { getStorageSync: () => undefined, setStorageSync: vi.fn() })
  const { showSiteSettings, hideSiteSettings } = await import('../src/features/site/state')
  showSiteSettings()
  showSiteSettings()
  await vi.advanceTimersByTimeAsync(0)
  expect(api.public).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(70_000)
  expect(api.public).toHaveBeenCalledTimes(2)
  hideSiteSettings()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(api.public).toHaveBeenCalledTimes(2)
  showSiteSettings()
  await vi.advanceTimersByTimeAsync(0)
  expect(api.public).toHaveBeenCalledTimes(3)
  hideSiteSettings()
})
