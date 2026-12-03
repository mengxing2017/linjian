interface NativeEntry {
  entryType: string
  name: string
  duration: number
  path?: string
  viewLayerRenderStartTime?: number
  viewLayerRenderEndTime?: number
}
interface PerformanceSource {
  createObserver: (callback: (list: { getEntries: () => NativeEntry[] }) => void) => {
    observe: (options: { entryTypes: string[] }) => void
    disconnect: () => void
  }
}
export interface PagePerformanceSample {
  type: 'script' | 'render'
  name: string
  path: string
  durationMs: number
  overBudget: boolean
  renderExecutionMs?: number
}
const samples: PagePerformanceSample[] = []
let stop: (() => void) | undefined
export function pagePerformanceSnapshot() { return samples.map(sample => ({ ...sample })) }

/** Native durations only: no network, lifecycle wall time or nextTick estimates. */
export function installPagePerformance(source?: PerformanceSource) {
  if (stop) return stop
  let observer: ReturnType<PerformanceSource['createObserver']> | undefined
  try {
    const native = (globalThis as { wx?: { getPerformance?: () => PerformanceSource } }).wx
    const performance = source ?? native?.getPerformance?.()
    if (!performance) return
    let active = true
    observer = performance.createObserver(list => {
      if (!active) return
      for (const entry of list.getEntries()) {
        if ((entry.entryType !== 'script' && entry.entryType !== 'render') || !Number.isFinite(entry.duration) || entry.duration < 0) continue
        const start = entry.viewLayerRenderStartTime, end = entry.viewLayerRenderEndTime
        const sample: PagePerformanceSample = {
          type: entry.entryType, name: entry.name, path: entry.path ?? '',
          durationMs: entry.duration, overBudget: entry.duration > 100,
        }
        if (entry.name === 'firstRender' && typeof start === 'number' && typeof end === 'number' && Number.isFinite(start) && Number.isFinite(end) && end >= start) sample.renderExecutionMs = end - start
        samples.push(sample)
        if (samples.length > 128) samples.shift()
      }
    })
    observer.observe({ entryTypes: ['render', 'script'] })
    const installed = observer
    stop = () => { active = false; installed.disconnect(); stop = undefined }
    return stop
  } catch { observer?.disconnect() }
}
