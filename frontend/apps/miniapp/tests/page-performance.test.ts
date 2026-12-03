import { expect, it, vi } from 'vitest'
import { installPagePerformance, pagePerformanceSnapshot } from '../src/shared/page-performance'

it('collects bounded native script/render samples and marks only durations over 100ms', () => {
  type Source = NonNullable<Parameters<typeof installPagePerformance>[0]>
  let notify!: Parameters<Source['createObserver']>[0]
  const observer = { observe: vi.fn(), disconnect: vi.fn() }
  const source = { createObserver: vi.fn((callback: typeof notify) => { notify = callback; return observer }) }
  const stop = installPagePerformance(source)!
  expect(installPagePerformance(source)).toBe(stop)
  expect(source.createObserver).toHaveBeenCalledOnce()
  expect(observer.observe).toHaveBeenCalledWith({ entryTypes: ['render', 'script'] })
  notify({ getEntries: () => [
    { entryType: 'navigation', name: 'route', duration: 500 },
    { entryType: 'script', name: 'evaluateScript', duration: NaN },
    { entryType: 'render', name: 'firstRender', duration: 201, path: 'pages/index/index', viewLayerRenderStartTime: 10, viewLayerRenderEndTime: 90 },
    { entryType: 'script', name: 'evaluateScript', duration: 100, path: '__APP__' },
  ] })
  expect(pagePerformanceSnapshot()).toEqual([
    { type: 'render', name: 'firstRender', durationMs: 201, path: 'pages/index/index', overBudget: true, renderExecutionMs: 80 },
    { type: 'script', name: 'evaluateScript', durationMs: 100, path: '__APP__', overBudget: false },
  ])
  notify({ getEntries: () => Array.from({ length: 140 }, () => ({ entryType: 'script', name: 'evaluateScript', duration: 1 })) })
  const snapshot = pagePerformanceSnapshot()
  expect(snapshot).toHaveLength(128)
  snapshot[0].durationMs = 999
  expect(pagePerformanceSnapshot()[0].durationMs).toBe(1)
  stop()
  notify({ getEntries: () => [{ entryType: 'render', name: 'firstRender', duration: 888 }] })
  expect(pagePerformanceSnapshot().at(-1)?.durationMs).toBe(1)
})
it('does not block startup when the performance API fails', () => {
  expect(() => installPagePerformance({ createObserver: () => { throw new Error('unsupported') } })).not.toThrow()
})
