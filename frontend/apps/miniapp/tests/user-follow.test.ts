import { expect, it, vi } from 'vitest'
import { setUserFollow } from '../src/pages/user/features/community/user-follow'

const api = vi.hoisted(() => ({ follow: vi.fn(), userProfile: vi.fn() }))
vi.mock('../src/features/community/api', () => ({ communityApi: api }))

it('writes an explicit relationship and reloads the confirmed profile', async () => {
  api.follow.mockResolvedValueOnce(undefined)
  api.userProfile.mockResolvedValueOnce({ viewer: { following: true } })
  expect(await setUserFollow('school', 'user', true)).toMatchObject({ viewer: { following: true } })
  expect(api.follow).toHaveBeenCalledExactlyOnceWith('school', 'user', true)
})
it('reconciles a lost response with a read rather than reversing or retrying the write', async () => {
  api.follow.mockRejectedValueOnce(new Error('网络异常'))
  api.userProfile.mockResolvedValueOnce({ viewer: { following: false } })
  expect(await setUserFollow('school', 'user', false)).toMatchObject({ viewer: { following: false } })
  expect(api.follow).toHaveBeenCalledExactlyOnceWith('school', 'user', false)
})
it('does not announce success if reconciliation disagrees or also fails', async () => {
  for (const readable of [true, false]) {
    api.follow.mockRejectedValueOnce(new Error('写入结果未知'))
    if (readable) api.userProfile.mockResolvedValueOnce({ viewer: { following: false } })
    else api.userProfile.mockRejectedValueOnce(new Error('读取失败'))
    await expect(setUserFollow('school', 'user', true)).rejects.toThrow('写入结果未知')
  }
  expect(api.follow).toHaveBeenCalledTimes(2)
})
