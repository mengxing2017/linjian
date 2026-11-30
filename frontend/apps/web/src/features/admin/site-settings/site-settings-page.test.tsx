import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SiteSettings } from './site-settings-page'
import { siteSettings, type AdminSiteSettings } from '../../site'

vi.mock('../../site', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../site')>()
  return {
    ...actual,
    siteSettings: { read: vi.fn(), update: vi.fn(), prepareLogo: vi.fn() },
  }
})
vi.mock('../operations/media-picker', () => ({
  MediaPicker: ({ label, onChange }: { label: string; onChange: (id: string | null) => void }) => (
    <button type="button" onClick={() => onChange('22222222-2222-4222-8222-222222222222')}>
      选择{label}
    </button>
  ),
}))

const empty: AdminSiteSettings = {
  revision: 0,
  site_name: null,
  logo_asset_id: null,
  miniapp_login_background_asset_id: null,
  logo_url: null,
  miniapp_login_background_url: null,
  title_subtitle: null,
  login_intro: null,
  icp_number: null,
  police_number: null,
  police_url: null,
  copyright_owner: null,
  copyright_start_year: null,
  copyright_end_mode: null,
  copyright_end_year: null,
  copyright_years: null,
  copyright_notice: null,
  updated_at: '2026-11-19T00:00:00Z',
  updated_by_name: null,
  history: [],
}

afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

function mount() {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={cache}>
      <SiteSettings />
    </QueryClientProvider>,
  )
}

it('prepares a previously bound logo without submitting or replacing the settings', async () => {
  const asset = '22222222-2222-4222-8222-222222222222'
  vi.mocked(siteSettings.read).mockResolvedValue({ ...empty, logo_asset_id: asset })
  vi.mocked(siteSettings.prepareLogo).mockResolvedValue({ asset_id: asset, variants: [{ variant: 'miniapp', width: 128, height: 128, size_bytes: 22980 }] })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '校验并生成已有 Logo' }))
  await screen.findByText(/已生成：128×128：23 KiB/)
  expect(siteSettings.prepareLogo).toHaveBeenCalledWith(asset)
  expect(siteSettings.update).not.toHaveBeenCalled()
})

it('saves every field with the loaded revision', async () => {
  vi.mocked(siteSettings.read).mockResolvedValue(empty)
  vi.mocked(siteSettings.update).mockResolvedValue({
    ...empty,
    revision: 1,
    site_name: '示例校园',
  })
  mount()
  const input = (await screen.findByLabelText('网站名称')) as HTMLInputElement
  await waitFor(() => expect(input.disabled).toBe(false))
  fireEvent.change(input, { target: { value: '示例校园' } })
  fireEvent.click(screen.getByRole('button', { name: '保存并生效' }))
  await waitFor(() => expect(siteSettings.update).toHaveBeenCalledTimes(1))
  expect(vi.mocked(siteSettings.update).mock.calls[0][0]).toMatchObject({
    revision: 0,
    site_name: '示例校园',
    logo_asset_id: null,
    miniapp_login_background_asset_id: null,
    title_subtitle: null,
    icp_number: null,
    police_number: null,
    police_url: null,
    copyright_owner: null,
  })
  await screen.findByText('已保存并生效，当前版本 1')
})

it('keeps local input when another administrator already saved', async () => {
  vi.mocked(siteSettings.read).mockResolvedValue(empty)
  vi.mocked(siteSettings.update).mockRejectedValue({
    status: 409,
    message: '内容已变化，请刷新后重试',
  })
  mount()
  const input = (await screen.findByLabelText('网站名称')) as HTMLInputElement
  await waitFor(() => expect(input.disabled).toBe(false))
  fireEvent.change(input, { target: { value: '校园新名称' } })
  fireEvent.click(screen.getByRole('button', { name: '保存并生效' }))
  await screen.findByText(/配置已被其他管理员更新/)
  expect(input.value).toBe('校园新名称')
  expect(screen.getByRole('button', { name: '重新加载' })).toBeTruthy()
})

it('previews and saves the selected miniapp login background', async () => {
  vi.mocked(siteSettings.read).mockResolvedValue(empty)
  vi.mocked(siteSettings.update).mockResolvedValue({
    ...empty,
    revision: 1,
    miniapp_login_background_asset_id: '22222222-2222-4222-8222-222222222222',
  })
  mount()
  const name = await screen.findByLabelText('网站名称')
  await waitFor(() => expect((name as HTMLInputElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: '选择小程序登录背景图' }))
  expect((await screen.findByAltText('小程序登录背景预览')).getAttribute('src')).toBe(
    '/api/v1/platform/resource-artwork/22222222-2222-4222-8222-222222222222',
  )
  fireEvent.click(screen.getByRole('button', { name: '保存并生效' }))
  await waitFor(() =>
    expect(siteSettings.update).toHaveBeenCalledWith(
      expect.objectContaining({
        miniapp_login_background_asset_id: '22222222-2222-4222-8222-222222222222',
        revision: 0,
      }),
    ),
  )
})
