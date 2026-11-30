import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { siteSettings, type PublicSiteSettings } from './api'
import { SiteBrand } from './brand'
import { SiteFooter } from './footer'
import { SiteSettingsProvider } from './provider'
import { EMPTY_SITE_SETTINGS } from './projection'

vi.mock('./api', () => ({
  siteSettings: { public: vi.fn() },
}))

const full: PublicSiteSettings = {
  revision: 3,
  site_name: '示例校园',
  logo_url: null,
  miniapp_login_background_url: null,
  title_subtitle: '校园内容运营',
  login_intro: '连接学校、内容与社区',
  icp_number: '京ICP备00000000号-1',
  police_number: '京公网安备 11000000000000号',
  police_url: 'https://beian.mps.gov.cn/#/query/webSearch?code=1',
  copyright_owner: '示例运营主体',
  copyright_years: '2024–2026',
  copyright_notice: '保留所有权利',
}

beforeEach(() => {
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

it('hides every empty footer group and the footer itself', () => {
  const empty = render(<SiteFooter value={EMPTY_SITE_SETTINGS} />)
  expect(empty.container.querySelector('footer')).toBeNull()
  empty.rerender(
    <SiteFooter value={{ ...EMPTY_SITE_SETTINGS, icp_number: '京ICP备1号' }} />,
  )
  expect(screen.getByText('京ICP备1号')).toBeTruthy()
  expect(screen.queryByText(/Copyright/)).toBeNull()
  expect(screen.queryByText(/京公网安备/)).toBeNull()
})

it('renders copyright, ICP query and police link with safe attributes', () => {
  render(<SiteFooter value={full} />)
  expect(
    screen.getByText('Copyright © 2024–2026 示例运营主体'),
  ).toBeTruthy()
  expect(screen.getByText('保留所有权利')).toBeTruthy()
  const icp = screen.getByRole('link', { name: '工信部备案查询' })
  expect(icp.getAttribute('href')).toBe('https://beian.miit.gov.cn/')
  const police = screen.getByRole('link', { name: /京公网安备/ })
  expect(police.getAttribute('href')).toBe(full.police_url)
  expect(police.getAttribute('target')).toBe('_blank')
  expect(police.getAttribute('rel')).toBe('noopener noreferrer')
})

it('renders the default logo independently of an empty site name', () => {
  const view = render(<SiteBrand value={EMPTY_SITE_SETTINGS} />)
  expect(view.container.textContent).toBe('')
  expect(screen.getByRole('img', { name: '站点标志' }).getAttribute('src')).toContain('logo-256.png')
  view.rerender(<SiteBrand value={{ ...full, site_name: '  ' }} />)
  expect(view.container.textContent).toBe('')
})

it('falls back from failed custom logos and recovers when the URL changes or is cleared', () => {
  const view = render(<SiteBrand value={{ ...full, web_logo_url: '/first.png' }} />)
  fireEvent.error(screen.getByRole('img'))
  expect(screen.getByRole('img').getAttribute('src')).toContain('logo-256.png')
  expect(screen.getByText('示例校园')).toBeTruthy()
  view.rerender(<SiteBrand value={{ ...full, web_logo_url: '/second.png' }} />)
  expect(screen.getByRole('img').getAttribute('src')).toBe('/second.png')
  view.rerender(<SiteBrand value={{ ...full, web_logo_url: '/first.png' }} />)
  expect(screen.getByRole('img').getAttribute('src')).toBe('/first.png')
  view.rerender(<SiteBrand value={EMPTY_SITE_SETTINGS} />)
  expect(screen.getByRole('img').getAttribute('src')).toContain('logo-256.png')
})

it('renders a configured logo without a fixed letter fallback', () => {
  render(
    <SiteBrand
      value={{
        ...full,
        site_name: null,
        logo_url: '/api/v1/site-branding/logo?v=3',
        miniapp_login_background_url: null,
      }}
    />,
  )
  const logo = screen.getByRole('img', { name: '站点标志' })
  expect(logo.getAttribute('src')).toBe('/api/v1/site-branding/logo?v=3')
})

it('loads public settings once and reuses the last successful value', async () => {
  vi.mocked(siteSettings.public).mockResolvedValue(full)
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={cache}>
      <SiteSettingsProvider>
        <h1>登录工作空间</h1>
        <SiteBrand className="auth-brand" />
        <SiteFooter />
      </SiteSettingsProvider>
    </QueryClientProvider>,
  )
  await waitFor(() => expect(screen.getByText('示例校园')).toBeTruthy())
  expect(screen.getByText('京ICP备00000000号-1')).toBeTruthy()
  expect(localStorage.getItem('linjian.site-settings.v1')).toContain('示例校园')
  expect(siteSettings.public).toHaveBeenCalledTimes(1)
})
