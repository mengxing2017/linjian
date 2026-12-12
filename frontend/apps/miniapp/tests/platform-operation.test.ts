import { location } from '../src/pages/user/features/school-context/location'
import { afterEach, expect, it, vi } from 'vitest'
import { platformOperation } from '../src/shared/platform-operation'
import { readLocalFile, writeLocalFile } from '../src/shared/local-files'
import { createCancellation } from '../src/shared/cancellation'
import { wechatLoginCode } from '../src/app/wechat-login'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
it('bounds callback-less reads and permits a fresh read after timeout without adopting a late result', async () => {
  vi.useFakeTimers()
  let complete!: (value: { data: ArrayBuffer }) => void
  const readFile = vi.fn(options => { complete = options.success })
  vi.stubGlobal('uni', { getFileSystemManager: () => ({ readFile }) })
  const pending = readLocalFile('/image')
  const expired = expect(pending).rejects.toThrow('读取超时')
  await vi.advanceTimersByTimeAsync(10000); await expired
  complete({ data: new ArrayBuffer(1) })
  readFile.mockImplementation(options => options.success({ data: new ArrayBuffer(2) }))
  expect((await readLocalFile('/new')).byteLength).toBe(2)
  expect(vi.getTimerCount()).toBe(0)
})
it('releases a stalled write and removes both a partial file and a late completed output', async () => {
  vi.useFakeTimers()
  let complete!: () => void
  const unlink = vi.fn()
  vi.stubGlobal('uni', { getFileSystemManager: () => ({ unlink, writeFile: (options: { success: () => void }) => { complete = options.success } }) })
  const pending = writeLocalFile('/old-account/image', new ArrayBuffer(1))
  const expired = expect(pending).rejects.toThrow('保存超时')
  await vi.advanceTimersByTimeAsync(10000); await expired
  expect(unlink).toHaveBeenCalledTimes(1)
  complete()
  expect(unlink).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})
it('stops a file waiter on scope cancellation and cleans up its late output', async () => {
  let complete!: () => void
  const unlink = vi.fn()
  vi.stubGlobal('uni', { getFileSystemManager: () => ({ unlink, writeFile: (options: { success: () => void }) => { complete = options.success } }) })
  const cancel = createCancellation()
  const pending = writeLocalFile('/old-account/image', new ArrayBuffer(1), cancel.signal)
  const ended = expect(pending).rejects.toThrow('取消')
  cancel.abort(); await ended
  complete()
  expect(unlink).toHaveBeenLastCalledWith(expect.objectContaining({ filePath: '/old-account/image' }))
})
it('does not discard an accepted platform result on duplicate success callbacks', async () => {
  const late = vi.fn()
  let complete!: (value: string) => void
  const pending = platformOperation<string>(resolve => { complete = resolve }, 'timeout', { late })
  complete('accepted'); expect(await pending).toBe('accepted')
  complete('accepted')
  expect(late).not.toHaveBeenCalled()
})
it('bounds a stalled WeChat login and ignores a late code without retaining its timer', async () => {
  vi.useFakeTimers()
  let complete!: (value: { code: string }) => void
  vi.stubGlobal('uni', { login: () => new Promise(resolve => { complete = resolve }) })
  const pending = wechatLoginCode()
  const expired = expect(pending).rejects.toMatchObject({ code: 'wechat_login_timeout' })
  await vi.advanceTimersByTimeAsync(10000); await expired
  complete({ code: 'late-code' })
  expect(vi.getTimerCount()).toBe(0)
})

it('bounds the non-interactive location permission lookup without opening a permission dialog', async () => {
  vi.useFakeTimers()
  const authorize = vi.fn()
  vi.stubGlobal('uni', { getSetting: () => new Promise(() => {}), authorize })
  const pending = location.authorize()
  const expired = expect(pending).rejects.toThrow('权限状态读取超时')
  await vi.advanceTimersByTimeAsync(10000); await expired
  expect(authorize).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('bounds a callback-less privacy lookup and ignores its late callback before a fresh lookup', async () => {
  vi.useFakeTimers()
  let complete!: (value: { needAuthorization: boolean }) => void
  const getPrivacySetting = vi.fn(options => { complete = options.success })
  vi.stubGlobal('uni', { getPrivacySetting })
  const pending = location.privacyRequired()
  const expired = expect(pending).rejects.toThrow('隐私授权状态读取超时')
  await vi.advanceTimersByTimeAsync(10000); await expired
  complete({ needAuthorization: false })
  getPrivacySetting.mockImplementation(options => options.success({ needAuthorization: true }))
  expect(await location.privacyRequired()).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})
it('bounds callback-less native location acquisition and permits a fresh attempt after a late position', async () => {
  vi.useFakeTimers()
  let complete!: (value: { latitude: number; longitude: number }) => void
  const getLocation = vi.fn(() => new Promise(resolve => { complete = resolve }))
  vi.stubGlobal('uni', { getLocation })
  const pending = location.locate()
  const expired = expect(pending).rejects.toMatchObject({ reason: 'failed' })
  await vi.advanceTimersByTimeAsync(10000); await expired
  complete({ latitude: 1, longitude: 2 })
  getLocation.mockResolvedValueOnce({ latitude: 23, longitude: 113 })
  expect(await location.locate()).toEqual({ latitude: 23, longitude: 113, coordinate_system: 'gcj02' })
  expect(vi.getTimerCount()).toBe(0)
})
it.each(['privacy', 'locate'])('cancels native %s waiting and releases its deadline without adopting late output', async phase => {
  vi.useFakeTimers()
  let finishPrivacy!: (value: { needAuthorization: boolean }) => void
  let finishLocation!: (value: { latitude: number; longitude: number }) => void
  vi.stubGlobal('uni', {
    getPrivacySetting: (options: { success: typeof finishPrivacy }) => { finishPrivacy = options.success },
    getLocation: () => new Promise(resolve => { finishLocation = resolve }),
  })
  const cancellation = createCancellation()
  const pending = phase === 'privacy' ? location.privacyRequired(cancellation.signal) : location.locate(cancellation.signal)
  const ended = expect(pending).rejects.toThrow()
  cancellation.abort(); await ended
  if (phase === 'privacy') finishPrivacy({ needAuthorization: false })
  else finishLocation({ latitude: 1, longitude: 2 })
  expect(vi.getTimerCount()).toBe(0)
})
