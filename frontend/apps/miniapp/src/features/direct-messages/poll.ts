export function createVisiblePoll(read: () => Promise<void>, interval: number) {
  let generation = 0, active = false, failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> | undefined
  function stop() { active = false; generation++; if (timer) clearTimeout(timer); timer = undefined }
  function refresh(): Promise<void> {
    if (running) return running
    if (timer) clearTimeout(timer)
    timer = undefined
    const turn = generation
    running = Promise.resolve().then(read).then(() => { failures = 0 }, () => { failures++ }).finally(() => {
      running = undefined
      if (active && turn === generation) timer = setTimeout(() => { timer = undefined; void refresh() }, Math.min(60_000, interval * 2 ** failures) + Math.floor(Math.random() * 500))
    })
    return running
  }
  function start() {
    stop(); active = true
    if (running) return running.finally(() => { if (active) void refresh() })
    return refresh()
  }
  return { start, stop, refresh }
}
