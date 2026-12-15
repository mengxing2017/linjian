import { afterEach, expect, it, vi } from 'vitest'
import { executeResourceAction } from '../src/pages/operations/features/operations/actions'
afterEach(() => vi.unstubAllGlobals())
const school = '60000000-0000-0000-0000-000000000001'
it('opens supported service pages through the correct APIs', async () => {
  const switchTab = vi.fn(), navigateTo = vi.fn()
  vi.stubGlobal('uni', { switchTab, navigateTo })
  await executeResourceAction({ kind: 'internal_page', page: 'feed' }, school)
  const post = '50000000-0000-0000-0000-000000000001'
  await executeResourceAction({ kind: 'internal_page', page: 'post', object_id: post }, school)
  expect(switchTab).toHaveBeenCalledWith({ url: '/pages/tabs/home' })
  expect(navigateTo).toHaveBeenCalledWith({ url: `/pages/index/detail?school=${school}&id=${post}` })
})
it('rejects removed pages without navigation', async () => {
  const navigateTo = vi.fn()
  vi.stubGlobal('uni', { navigateTo })
  for (const page of ['resources', 'legal']) {
    await expect(executeResourceAction({ kind: 'internal_page', page }, school)).rejects.toThrow('站内目标不可用')
  }
  expect(navigateTo).not.toHaveBeenCalled()
})
it('propagates navigation failures to the caller', async () => {
  vi.stubGlobal('uni', { switchTab: vi.fn().mockRejectedValue(new Error('打开失败')) })
  await expect(executeResourceAction({ kind: 'internal_page', page: 'feed' }, school)).rejects.toThrow('打开失败')
})
