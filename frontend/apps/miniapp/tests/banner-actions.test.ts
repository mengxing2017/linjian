import { afterEach, expect, it, vi } from 'vitest'
import { executeBannerAction } from '../src/features/operations/banner-actions'
afterEach(() => vi.unstubAllGlobals())
const school = '60000000-0000-0000-0000-000000000001'
it('rejects external banner actions even if a malformed response reaches the client', async () => {
  const navigateTo=vi.fn(),setClipboardData=vi.fn(),navigateToMiniProgram=vi.fn()
  vi.stubGlobal('uni',{navigateTo,setClipboardData,navigateToMiniProgram})
  for(const action of [{kind:'external_link',url:'https://example.com'},{kind:'copy_link',url:'https://example.com'},{kind:'mini_program',app_id:'wx0123456789abcdef'},{kind:'internal_page',page:'https://example.com'}]) {
    await expect(executeBannerAction(action, school)).rejects.toThrow()
  }
  expect(navigateTo).not.toHaveBeenCalled();expect(setClipboardData).not.toHaveBeenCalled();expect(navigateToMiniProgram).not.toHaveBeenCalled()
})
it('keeps the existing internal banner navigation available', async () => {
  const switchTab=vi.fn().mockResolvedValue({}),navigateTo=vi.fn().mockResolvedValue({})
  vi.stubGlobal('uni',{switchTab,navigateTo})
  await executeBannerAction({kind:'internal_page',page:'feed'}, school)
  await executeBannerAction({kind:'internal_page',page:'post',object_id:'50000000-0000-0000-0000-000000000001'}, school)
  await expect(executeBannerAction({kind:'internal_page',page:'post',object_id:'50000000-0000-0000-0000-000000000001'}, '')).rejects.toThrow('帖子目标无效')
  expect(switchTab).toHaveBeenCalledWith({url:'/pages/tabs/home'})
  expect(navigateTo).toHaveBeenCalledExactlyOnceWith({url:`/pages/index/detail?school=${school}&id=50000000-0000-0000-0000-000000000001`})
})
