import { createCancellation } from './cancellation'

type Signal = ReturnType<typeof createCancellation>['signal']
interface Job {
  send: (signal: Signal) => Promise<unknown>
  current: () => boolean
  resolve: (accepted: boolean) => void
  delays: readonly number[]
  attempt: number
  readyAt: number
  deadline: number
  active: boolean
  cancellation?: ReturnType<typeof createCancellation>
}
// Best-effort analytics: dropping new events on overflow must never block navigation.
export function createBestEffortQueue(capacity = 32, concurrency = 2, ttlMs = 15_000) {
  const jobs = new Set<Job>()
  let timer: ReturnType<typeof setTimeout> | undefined
  function finish(job: Job, accepted: boolean) {
    if (!jobs.delete(job)) return
    job.cancellation?.abort()
    job.resolve(accepted)
  }
  function pump() {
    clearTimeout(timer)
    timer = undefined
    const now = Date.now()
    for (const job of jobs) if (!job.current() || now >= job.deadline) finish(job, false)
    let running = [...jobs].filter(job => job.active).length
    for (const job of jobs) {
      if (running >= concurrency) break
      if (job.active || job.readyAt > now) continue
      running++
      job.active = true
      job.cancellation = createCancellation()
      job.attempt++
      let request: Promise<unknown>
      try { request = Promise.resolve(job.send(job.cancellation.signal)) }
      catch (error) { request = Promise.reject(error) }
      void request.then(() => {
        if (!jobs.has(job)) return
        finish(job, job.current() && Date.now() < job.deadline)
        pump()
      }, error => {
        if (!jobs.has(job)) return
        const status = error && typeof error === 'object' && 'status' in error ? Number(error.status) : 0
        if (!job.current() || Date.now() >= job.deadline || job.attempt >= job.delays.length ||
            (status >= 400 && status < 500 && status !== 409)) finish(job, false)
        else {
          job.active = false
          job.cancellation = undefined
          job.readyAt = Date.now() + job.delays[job.attempt]!
        }
        pump()
      })
    }
    if (!jobs.size) return
    let wakeAt = Infinity
    for (const job of jobs) {
      wakeAt = Math.min(wakeAt, job.deadline)
      if (!job.active && running < concurrency) wakeAt = Math.min(wakeAt, job.readyAt)
    }
    timer = setTimeout(pump, Math.max(1, wakeAt - Date.now()))
  }
  function run(send: Job['send'], current: Job['current'], delays: readonly number[] = [0, 300, 1500]) {
    if (!current() || jobs.size >= capacity) return Promise.resolve(false)
    const now = Date.now()
    const result = new Promise<boolean>(resolve => {
      jobs.add({ send, current, resolve, delays, attempt: 0, readyAt: now, deadline: now + ttlMs, active: false })
    })
    pump()
    return result
  }
  function clear() {
    clearTimeout(timer)
    timer = undefined
    for (const job of jobs) finish(job, false)
  }
  function snapshot() {
    return { size: jobs.size, running: [...jobs].filter(job => job.active).length, capacity, concurrency, ttlMs }
  }
  return { run, clear, snapshot }
}
