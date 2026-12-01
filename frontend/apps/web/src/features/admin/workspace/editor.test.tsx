import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Editor } from './editor'

afterEach(cleanup)

it('confirms the write before refresh and retries reads without repeating account creation', async () => {
  const write = vi.fn().mockResolvedValue(undefined)
  const refresh = vi.fn().mockRejectedValueOnce(new Error('列表不可用')).mockResolvedValue(undefined)
  render(<Editor fields={[{ name: 'name', title: '名称' }]} onSave={write} onSaved={refresh} success="后台账号已创建" />)
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '测试账号' } })
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }))
  await screen.findByText('后台账号已创建，后续刷新失败，请重试刷新')
  expect(screen.getByText('后台账号已创建')).toBeTruthy()
  expect(screen.getByRole('button', { name: /保\s*存/ })).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByRole('button', { name: '重试刷新' }))
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2))
  expect(write).toHaveBeenCalledExactlyOnceWith({ name: '测试账号' })
})

it('preserves the draft and omits success when the account write is rejected', async () => {
  const write = vi.fn().mockRejectedValue(new Error('账号已存在'))
  const refresh = vi.fn()
  render(<Editor fields={[{ name: 'name', title: '名称' }]} onSave={write} onSaved={refresh} success="后台账号已创建" />)
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '保留草稿' } })
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }))
  await screen.findByText('账号已存在')
  expect(screen.getByLabelText('名称')).toHaveProperty('value', '保留草稿')
  expect(screen.queryByText('后台账号已创建')).toBeNull()
  expect(refresh).not.toHaveBeenCalled()
})
