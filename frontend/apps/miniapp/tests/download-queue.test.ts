import { afterEach, expect, it, vi } from 'vitest'
import { createDownloadQueue } from '../src/shared/download-queue'
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it('shares a bounded download budget and releases slots after success and failure', async () => {
  const queue = createDownloadQueue(1)
  let finish!: () => void
  const first = queue.run(() => new Promise<void>(resolve => { finish = resolve }))
  const work = vi.fn().mockRejectedValue(new Error('网络错误'))
  const second = queue.run(work)
  const failed = expect(second).rejects.toThrow('网络错误')
  const third = queue.run(async () => '完成')
  expect(work).not.toHaveBeenCalled()
  finish()
  await first
  await failed
  expect(await third).toBe('完成')
})

it('starts an interactive QR before queued background work without increasing concurrency', async () => {
  const queue = createDownloadQueue(1)
  let finish!: () => void
  const first = queue.run(() => new Promise<void>(resolve => { finish = resolve }))
  const order: string[] = []
  const background = queue.run(async () => { order.push('background') }, undefined, 'background')
  const qr = queue.run(async () => { order.push('qr') }, undefined, 'interaction')
  finish()
  await Promise.all([first, background, qr])
  expect(order).toEqual(['qr', 'background'])
})

it('ages background work so repeated interactions cannot starve it', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(0)
  const queue = createDownloadQueue(1)
  let finish!: () => void
  const first = queue.run(() => new Promise<void>(resolve => { finish = resolve }))
  const order: string[] = []
  const background = queue.run(async () => { order.push('background') }, undefined, 'background')
  now.mockReturnValue(6000)
  const qr = queue.run(async () => { order.push('qr') }, undefined, 'interaction')
  finish()
  await Promise.all([first, background, qr])
  expect(order).toEqual(['background', 'qr'])
})

it('expires queued work before it starts a separate network timeout', async () => {
  vi.useFakeTimers()
  const queue = createDownloadQueue(1, 100)
  let finish!: () => void
  const first = queue.run(() => new Promise<void>(resolve => { finish = resolve }))
  const work = vi.fn()
  const expired = expect(queue.run(work)).rejects.toThrow('排队超时')
  await vi.advanceTimersByTimeAsync(100)
  await expired
  finish(); await first
  expect(work).not.toHaveBeenCalled()
})
it('cancels queued work without launching it and clears old-scope downloads', async () => {
  const queue = createDownloadQueue(1)
  let finish!: () => void
  const first = queue.run(() => new Promise<void>(resolve => { finish = resolve }))
  const controller = new AbortController()
  const work = vi.fn().mockResolvedValue('旧学校')
  const second = queue.run(work, controller.signal)
  const cancelled = expect(second).rejects.toThrow('请求已取消')
  controller.abort()
  await cancelled
  const third = queue.run(work)
  const cleared = expect(third).rejects.toThrow('请求已取消')
  queue.clear()
  await cleared
  finish()
  await first
  expect(work).not.toHaveBeenCalled()
  expect(await queue.run(async () => '新学校')).toBe('新学校')
})

it('honors a shorter per-request queue deadline without consuming a network slot', async () => {
  vi.useFakeTimers()
  const queue = createDownloadQueue(1)
  let finish!: () => void
  const active = queue.run(() => new Promise<void>(resolve => { finish = resolve }))
  const work = vi.fn()
  const expired = expect(queue.run(work, undefined, 'interaction', 100)).rejects.toThrow('排队超时')
  await vi.advanceTimersByTimeAsync(100)
  await expired
  expect(work).not.toHaveBeenCalled()
  finish(); await active
})
