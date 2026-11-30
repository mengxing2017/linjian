interface Signal {
  readonly aborted: boolean
  addEventListener(type: 'abort', callback: () => void, options?: { once: boolean }): void
  removeEventListener(type: 'abort', callback: () => void): void
}

export function createDownloadQueue(limit = 2) {
  const pending: { start: () => void; cancel: () => void }[] = []
  let running = 0
  function pump() {
    while (running < limit && pending.length) pending.shift()?.start()
  }
  function run<T>(work: () => Promise<T>, signal?: Signal): Promise<T> {
    return new Promise((resolve, reject) => {
      const job = {
        cancel() {
          const index = pending.indexOf(job)
          if (index >= 0) pending.splice(index, 1)
          signal?.removeEventListener('abort', job.cancel)
          reject(new Error('请求已取消'))
        },
        start() {
          signal?.removeEventListener('abort', job.cancel)
          if (signal?.aborted) { job.cancel(); return }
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
