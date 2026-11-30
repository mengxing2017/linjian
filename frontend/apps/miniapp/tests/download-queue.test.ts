import { expect, it, vi } from 'vitest'
import { createDownloadQueue } from '../src/shared/download-queue'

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
