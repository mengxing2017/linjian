import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { CustomerConfiguration } from './customer'
import { operationsApi, product } from './api'
import type { CustomerConfig } from './api'

vi.mock('./api', () => ({ operationsApi: { customer: vi.fn(), saveCustomer: vi.fn() }, product: { artwork: { prepareContactQr: vi.fn().mockResolvedValue({ policy_version: 1 }) } } }))
vi.mock('./media-picker', () => ({ MediaPicker: ({ label, onChange, onBusyChange }: { label: string; onChange: (id: string | null) => void; onBusyChange?: (busy: boolean) => void }) => <div><button onClick={() => onChange('image')}>{label}</button><button onClick={() => onBusyChange?.(true)}>上传{label}</button><button onClick={() => onBusyChange?.(false)}>完成上传</button></div> }))

const initial: CustomerConfig = { id: 'current', revision: 1, enabled: true, service_asset_id: null, join_asset_id: null, business_asset_id: null, fallback_asset_id: null, note: '原始提示' }
beforeEach(() => {
  vi.mocked(product.artwork.prepareContactQr).mockReset().mockResolvedValue({ id: 'image', policy_version: 1 })
  vi.mocked(operationsApi.customer).mockReset().mockResolvedValue(initial)
  vi.mocked(operationsApi.saveCustomer).mockReset().mockResolvedValue({ ...initial, revision: 2 })
})

it('revalidates existing references and blocks save when a legacy QR is invalid', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValue({ ...initial, fallback_asset_id: 'legacy' })
  vi.mocked(product.artwork.prepareContactQr).mockRejectedValueOnce(new Error('二维码图片不能超过 512 KiB'))
  show()
  await editNote()
  fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
  await screen.findByText('通用兜底码：二维码图片不能超过 512 KiB')
  expect(product.artwork.prepareContactQr).toHaveBeenCalledWith('legacy')
  expect(operationsApi.saveCustomer).not.toHaveBeenCalled()
})

it('allows emergency disabling without preparing unchanged invalid references', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValue({ ...initial, fallback_asset_id: 'legacy' })
  show()
  fireEvent.click(await screen.findByRole('switch'))
  fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
  await waitFor(() => expect(operationsApi.saveCustomer).toHaveBeenCalled())
  expect(product.artwork.prepareContactQr).not.toHaveBeenCalled()
})
afterEach(cleanup)
function show() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CustomerConfiguration /></QueryClientProvider>)
}

async function editNote(value = '本地草稿') {
  fireEvent.change(await screen.findByRole('textbox', { name: '用户提示文案' }), { target: { value } })
}

it('summarizes missing images, allows saving and refreshes server-normalized values', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValueOnce(initial).mockResolvedValue({ ...initial, revision: 2, note: '规范化提示' })
  show()
  expect(await screen.findByText('平台客服、我要加盟、商务合作暂无二维码，仍可保存配置。')).toBeTruthy()
  expect(screen.getByRole('button', { name: '保存配置' })).toHaveProperty('disabled', true)
  await editNote()
  fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
  await screen.findByDisplayValue('规范化提示')
  expect(operationsApi.saveCustomer).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, revision: 1, fallback_asset_id: null }))
  expect(screen.queryByText('申请加盟二维码')).toBeNull()
})

it('computes dedicated/fallback sources and shows only missing entries without blocking save', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValue({ ...initial, service_asset_id: 'dedicated' })
  show()
  await screen.findByText('专属码')
  expect(screen.getByText('我要加盟、商务合作暂无二维码，仍可保存配置。')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '通用兜底码：设置兜底码' }))
  fireEvent.click(await screen.findByRole('button', { name: '通用兜底码二维码' }))
  expect(screen.queryByAltText('通用兜底码图片')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '应用到草稿' }))
  expect(screen.getAllByText('通用兜底')).toHaveLength(2)
  expect(screen.queryByText(/暂无二维码，仍可保存配置/)).toBeNull()
  expect(screen.getByAltText('通用兜底码图片').getAttribute('src')).toBe('/api/v1/platform/resource-artwork/image')
  expect(screen.queryByAltText('我要加盟图片')).toBeNull()
  fireEvent.click(screen.getByRole('switch'))
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false')
})

it('blocks writes during image upload', async () => {
  show()
  await editNote()
  fireEvent.click(screen.getByRole('button', { name: '平台客服：设置专属码' }))
  fireEvent.click(await screen.findByRole('button', { name: '上传平台客服二维码' }))
  expect(screen.getByText('保存配置').closest('button')).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: '应用到草稿' })).toHaveProperty('disabled', true)
  expect(screen.getByRole('button', { name: /取\s*消/ })).toHaveProperty('disabled', true)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.getByRole('dialog')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '完成上传' }))
  fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }))
  expect(operationsApi.saveCustomer).not.toHaveBeenCalled()
})

it('requires explicit confirmed reload on revision conflict and never repeats the stale write', async () => {
  vi.mocked(operationsApi.saveCustomer).mockRejectedValueOnce(Object.assign(new Error('冲突'), { status: 409 }))
  show()
  const input = await screen.findByDisplayValue('原始提示')
  fireEvent.change(input, { target: { value: '本地草稿' } })
  fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
  await screen.findByText(/配置已被其他管理员更新/)
  expect(screen.getByDisplayValue('本地草稿')).toBeTruthy()
  expect(screen.getByRole('button', { name: '保存配置' })).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('button', { name: '重新加载配置' }))
  const cancel = await screen.findByRole('button', { name: /取\s*消/ })
  await act(async () => { fireEvent.click(cancel) })
  expect(operationsApi.customer).toHaveBeenCalledOnce()
  vi.mocked(operationsApi.customer).mockResolvedValue({ ...initial, revision: 3, note: '他人更新' })
  fireEvent.click(screen.getByRole('button', { name: '重新加载配置' }))
  fireEvent.click(await screen.findByRole('button', { name: /确\s*认/ }))
  await screen.findByDisplayValue('他人更新')
  expect(operationsApi.saveCustomer).toHaveBeenCalledOnce()
})

it('retries only reads when saving succeeded but the subsequent refresh failed', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValueOnce(initial).mockRejectedValueOnce(new Error('读取失败')).mockResolvedValue({ ...initial, revision: 2 })
  show()
  await editNote()
  fireEvent.click(screen.getByRole('button', { name: '保存配置' }))
  await screen.findByText('配置已保存，读取最新配置失败，请重试读取')
  expect(screen.getByRole('button', { name: '保存配置' })).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('button', { name: '重试读取最新配置' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '重试读取最新配置' })).toBeNull())
  expect(screen.getByRole('button', { name: '保存配置' })).toHaveProperty('disabled', true)
  expect(operationsApi.saveCustomer).toHaveBeenCalledOnce()
  expect(operationsApi.customer).toHaveBeenCalledTimes(3)
})

it('shows four saved thumbnails, with a separate error state that preserves the selected asset', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValue({ ...initial, service_asset_id: 'support', join_asset_id: 'join', business_asset_id: 'biz', fallback_asset_id: 'common' })
  show()
  const grid = await screen.findByRole('region', { name: '联系二维码' })
  expect(within(grid).getAllByRole('listitem')).toHaveLength(4)
  expect(within(grid).getAllByAltText(/图片/).map(image => image.getAttribute('src'))).toEqual(['support', 'join', 'biz', 'common'].map(id => `/api/v1/platform/resource-artwork/${id}`))
  fireEvent.error(within(grid).getByAltText('通用兜底码图片'))
  expect(within(grid).getByText('图片加载失败')).toBeTruthy()
  expect(within(grid).getByText('三个入口均有专属码，暂不使用。')).toBeTruthy()
  expect(within(grid).getByRole('button', { name: '通用兜底码：更换兜底码' })).toBeTruthy()
})

it('keeps edits local to the dialog until applied and restores thumbnails on confirmed discard', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValue({ ...initial, service_asset_id: 'dedicated', fallback_asset_id: 'common' })
  show()
  const edit = await screen.findByRole('button', { name: '平台客服：更换专属码' })
  fireEvent.click(edit)
  fireEvent.click(await screen.findByRole('button', { name: '移除二维码' }))
  fireEvent.click(screen.getByRole('button', { name: /取\s*消/ }))
  expect(screen.getByAltText('平台客服图片').getAttribute('src')).toContain('/dedicated')
  fireEvent.click(edit)
  fireEvent.click(await screen.findByRole('button', { name: '移除二维码' }))
  fireEvent.click(screen.getByRole('button', { name: '应用到草稿' }))
  expect(screen.queryByAltText('平台客服图片')).toBeNull()
  expect(screen.getAllByText('未设置专属码 · 使用兜底')).toHaveLength(3)
  fireEvent.click(screen.getByRole('button', { name: '放弃修改' }))
  fireEvent.click(await screen.findByRole('button', { name: /确\s*认/ }))
  expect((await screen.findByAltText('平台客服图片')).getAttribute('src')).toContain('/dedicated')
  expect(operationsApi.saveCustomer).not.toHaveBeenCalled()
})

it('previews saved and draft configurations, including fallback and hidden states', async () => {
  vi.mocked(operationsApi.customer).mockResolvedValue({ ...initial, fallback_asset_id: 'common' })
  show()
  const preview = await screen.findByRole('button', { name: '预览小程序' })
  fireEvent.click(preview)
  const currentDialog = async () => within(await screen.findByRole('dialog', { name: '小程序展示预览' }))
  const dialog = await currentDialog()
  expect(dialog.getByText(/已保存配置示意/)).toBeTruthy()
  fireEvent.click(dialog.getByRole('radio', { name: '我要加盟' }))
  expect(dialog.getByText('当前使用平台统一联系方式，添加后请备注：我要加盟')).toBeTruthy()
  expect(dialog.getByAltText('我要加盟图片').getAttribute('src')).toContain('/common')
  fireEvent.click(dialog.getByRole('button', { name: '关闭预览' }))
  await editNote('更新后的文案')
  fireEvent.click(preview)
  const draftDialog = await currentDialog()
  expect(draftDialog.getByText(/草稿预览/)).toBeTruthy()
  expect(draftDialog.getByText('更新后的文案')).toBeTruthy()
  fireEvent.click(draftDialog.getByRole('button', { name: '关闭预览' }))
  fireEvent.click(screen.getByRole('switch'))
  fireEvent.click(preview)
  const hiddenDialog = await currentDialog()
  expect(hiddenDialog.getByText('联系入口已隐藏')).toBeTruthy()
  expect(hiddenDialog.queryByAltText(/图片/)).toBeNull()
  expect(operationsApi.saveCustomer).not.toHaveBeenCalled()
})

it('provides a retry when the initial configuration read fails', async () => {
  vi.mocked(operationsApi.customer).mockRejectedValueOnce(new Error('初始读取失败'))
  show()
  fireEvent.click(await screen.findByRole('button', { name: '重试读取配置' }))
  await screen.findByDisplayValue('原始提示')
  expect(operationsApi.saveCustomer).not.toHaveBeenCalled()
})
