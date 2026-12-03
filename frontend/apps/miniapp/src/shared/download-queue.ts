import { recordPerformance } from './performance'
interface Signal {
  readonly aborted: boolean
  addEventListener(type: 'abort', callback: () => void, options?: { once: boolean }): void
  removeEventListener(type: 'abort', callback: () => void): void
}

export type DownloadPriority = 'interaction' | 'visible' | 'background'

export function createDownloadQueue(limit = 2, maxWaitMs = 15000) {
  const pending: { start: () => void; cancel: () => void; priority: number; queuedAt: number }[] = []
  const priorities = { interaction: 0, visible: 1, background: 2 }
  let running = 0
  function pump() {
    while (running < limit && pending.length) {
      const now = Date.now()
      const started = Date.now()
      let best = 0
      const score = (index: number) => pending[index].priority - Math.floor((now - pending[index].queuedAt) / 2000)
      for (let index = 1; index < pending.length; index++) {
        if (score(index) < score(best) || (score(index) === score(best) && pending[index].queuedAt < pending[best].queuedAt)) best = index
      }
      recordPerformance({ stage: 'queue_select', durationMs: Date.now() - started, count: pending.length })
      pending.splice(best, 1)[0].start()
    }
  }
  function run<T>(work: () => Promise<T>, signal?: Signal, priority: DownloadPriority = 'visible', waitMs = maxWaitMs): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = pending.indexOf(job)
        if (index < 0) return
        pending.splice(index, 1)
        cleanup()
        reject(new Error('图片排队超时，请重试'))
      }, Math.min(maxWaitMs, waitMs))
      const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', job.cancel) }
      const job = {
        priority: priorities[priority],
        queuedAt: Date.now(),
        cancel() {
          const index = pending.indexOf(job)
          if (index >= 0) pending.splice(index, 1)
          cleanup()
          reject(new Error('请求已取消'))
        },
        start() {
          cleanup()
          if (signal?.aborted) { job.cancel(); return }
          recordPerformance({ stage: 'download_queue', durationMs: Date.now() - job.queuedAt, priority })
          running++
          const finish = () => { running--; pump() }
          try {
            work().then(value => { finish(); resolve(value) }, cause => { finish(); reject(cause) })
          } catch (cause) { finish(); reject(cause) }
        },
      }
      if (signal?.aborted) { job.cancel(); return }
      pending.push(job)
      signal?.addEventListener('abort', job.cancel, { once: true })
      pump()
    })
  }
  function clear() {
    for (const job of pending.splice(0)) job.cancel()
  }
  return { run, clear }
}
