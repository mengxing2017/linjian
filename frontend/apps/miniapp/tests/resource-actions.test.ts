import { afterEach, expect, it, vi } from 'vitest'
import { executeResourceAction } from '../src/pages/operations/features/operations/actions'
afterEach(() => vi.unstubAllGlobals())
const school = '60000000-0000-0000-0000-000000000001'
it('opens the configured school post through the miniapp page API', async () => {
  const navigateTo = vi.fn()
  vi.stubGlobal('uni', { navigateTo })
  const post = '50000000-0000-0000-0000-000000000001'
  await executeResourceAction({ kind: 'internal_page', page: 'post', object_id: post }, school)
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ url: `/pages/index/detail?school=${school}&id=${post}` })
})
it('rejects removed pages without navigation', async () => {
  const navigateTo = vi.fn()
  vi.stubGlobal('uni', { navigateTo })
  for (const page of ['feed', 'resources', 'legal']) {
    await expect(executeResourceAction({ kind: 'internal_page', page }, school)).rejects.toThrow('站内目标不可用')
  }
  expect(navigateTo).not.toHaveBeenCalled()
})
it('propagates navigation failures to the caller', async () => {
  vi.stubGlobal('uni', { navigateTo: vi.fn().mockRejectedValue(new Error('打开失败')) })
  const post = '50000000-0000-0000-0000-000000000001'
  await expect(executeResourceAction({ kind: 'internal_page', page: 'post', object_id: post }, school)).rejects.toThrow('打开失败')
})
