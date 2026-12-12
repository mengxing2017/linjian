import { expect, it, vi } from 'vitest'
import { nextTick, shallowRef } from 'vue'
import { readFileSync } from 'node:fs'
import { createSiteState, DEFAULT_SITE_LOGO, validSettings } from '../src/features/site/state-machine'
import type { PublicSiteSettings } from '../src/features/site/api'
import { component, findAll, mount } from './support/vue-component'

const empty: PublicSiteSettings = JSON.parse(readFileSync(new URL('../../../../api-contract/fixtures/site-settings-public-empty.json', import.meta.url), 'utf8')).data.attributes
const logo = `/api/v1/site-branding/logos/${'a'.repeat(64)}/miniapp.png`
const logoImage = component(new URL('../src/pages/user/features/site/SiteLogoImage.vue', import.meta.url))

function state(cached?: unknown) {
  let time = 100_000
  const fetch = vi.fn<() => Promise<PublicSiteSettings>>().mockResolvedValue({ ...empty, revision: 1, site_name: '新站点' })
  const write = vi.fn()
  const machine = createSiteState({ origin: () => 'https://api.linjian.test', read: () => cached, write, fetch, now: () => time })
  return { ...machine, fetch, write, advance: (amount: number) => { time += amount } }
}

it('shares in-flight requests and throttles only after success', async () => {
  const site = state()
  const first = site.refresh()
  expect(site.refresh()).toBe(first)
  await first
  expect(site.fetch).toHaveBeenCalledTimes(1)
  expect(site.settings.value?.site_name).toBe('新站点')
  await site.refresh()
  expect(site.fetch).toHaveBeenCalledTimes(1)
  site.advance(60_000)
  await site.refresh()
  expect(site.fetch).toHaveBeenCalledTimes(2)
})

it('restores only a matching origin and schema and never regresses revisions', async () => {
  const cached = { schema: 2, origin: 'https://api.linjian.test', settings: { ...empty, revision: 8, site_name: '缓存站点', miniapp_logo_url: logo }, checkedAt: 0 }
  const site = state(cached)
  site.restore()
  expect(site.settings.value?.site_name).toBe('缓存站点')
  await site.refresh()
  expect(site.settings.value?.revision).toBe(8)
  expect(site.write.mock.calls[0][0].settings.revision).toBe(8)
  for (const invalid of [{ ...cached, origin: 'https://other.test' }, { ...cached, schema: 1 }, { ...cached, settings: { revision: 8 } }]) {
    const other = state(invalid)
    other.restore()
    expect(other.settings.value).toBeUndefined()
  }
})

it('keeps cached data on failure, backs off and does not postpone successful refresh time', async () => {
  const site = state()
  await site.refresh()
  site.advance(60_000)
  site.fetch.mockRejectedValueOnce(new Error('offline'))
  await site.refresh()
  expect(site.settings.value?.site_name).toBe('新站点')
  await site.refresh()
  expect(site.fetch).toHaveBeenCalledTimes(2)
  site.advance(5_000)
  site.fetch.mockResolvedValue({ ...empty, revision: 2, miniapp_logo_url: null })
  await site.refresh()
  expect(site.settings.value?.miniapp_logo_url).toBeNull()
  expect(site.fetch).toHaveBeenCalledTimes(3)
})

it('rejects untrusted URLs and never uses the old full-size logo as a miniapp image', () => {
  expect(validSettings({ ...empty, miniapp_logo_url: 'https://other.test/logo.png' })).toBe(false)
  expect(validSettings({ ...empty, miniapp_logo_url: logo.replace('miniapp.png', 'web.png') })).toBe(false)
  expect(validSettings({ ...empty, miniapp_logo_url: logo })).toBe(true)
  const settings = shallowRef({ ...empty, logo_url: '/api/v1/site-branding/logo?v=1' })
  const mounted = mount(component(new URL('../src/pages/user/features/site/SiteBrand.vue', import.meta.url), {
    './state': { siteState: { settings } }, './api': { brandingImageUrl: (path: string) => 'https://api.linjian.test' + path },
    './state-machine': { DEFAULT_SITE_LOGO },
    './SiteLogoImage.vue': { default: logoImage },
  }))
  expect(findAll(mounted.root, node => node.type === 'image')[0].props.src).toBe(DEFAULT_SITE_LOGO)
  mounted.unmount()
})

it('updates the name and image reactively, falls back once and recovers for a new URL or clear', async () => {
  const settings = shallowRef<PublicSiteSettings>({ ...empty, revision: 1, site_name: '站点一', miniapp_logo_url: logo })
  const mounted = mount(component(new URL('../src/pages/user/features/site/SiteBrand.vue', import.meta.url), {
    './state': { siteState: { settings } }, './api': { brandingImageUrl: (path: string) => 'https://api.linjian.test' + path },
    './state-machine': { DEFAULT_SITE_LOGO },
    './SiteLogoImage.vue': { default: logoImage },
  }))
  const image = () => findAll(mounted.root, node => node.type === 'image')[0]
  expect(image().props.src).toBe('https://api.linjian.test' + logo)
  const oldError = image().props.onError as () => void
  ;(image().props.onError as () => void)()
  await nextTick()
  expect(image().props.src).toBe(DEFAULT_SITE_LOGO)
  ;(image().props.onError as () => void)()
  settings.value = { ...settings.value, revision: 2, site_name: '站点二', miniapp_logo_url: logo.replace('a'.repeat(64), 'b'.repeat(64)) }
  await nextTick()
  expect(image().props.src).not.toBe(DEFAULT_SITE_LOGO)
  oldError()
  await nextTick()
  expect(image().props.src).not.toBe(DEFAULT_SITE_LOGO)
  expect(findAll(mounted.root, node => node.type === 'text')[0].text).toBe('站点二')
  settings.value = { ...settings.value, revision: 3, site_name: null, miniapp_logo_url: null }
  await nextTick()
  expect(image().props.src).toBe(DEFAULT_SITE_LOGO)
  expect(findAll(mounted.root, node => node.type === 'text')).toHaveLength(0)
  mounted.unmount()
})
