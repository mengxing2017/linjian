import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.useRealTimers())
function setup() {
  vi.useFakeTimers()
  let app: { linjianTabbar?: { attach: ReturnType<typeof vi.fn>; detach: ReturnType<typeof vi.fn> } } = {}
  let definition!: { lifetimes: { attached: () => void; detached: () => void }; pageLifetimes: { show: () => void } }
  new Function('Component', 'getApp', readFileSync(new URL('../src/custom-tab-bar/index.js', import.meta.url), 'utf8'))(
    (value: typeof definition) => { definition = value }, () => app,
  )
  const instance = {}
  return {
    attach: () => definition.lifetimes.attached.call(instance),
    detach: () => definition.lifetimes.detached.call(instance),
    show: () => definition.pageLifetimes.show.call(instance),
    ready: () => { const bridge = { attach: vi.fn(), detach: vi.fn() }; app = { linjianTabbar: bridge }; return bridge },
  }
}
it('deduplicates pending retries and cancels them when detached', () => {
  const state = setup()
  state.attach(); state.show(); state.show()
  expect(vi.getTimerCount()).toBe(1)
  state.detach()
  expect(vi.getTimerCount()).toBe(0)
  const bridge = state.ready()
  vi.advanceTimersByTime(3000)
  state.show()
  expect(bridge.attach).not.toHaveBeenCalled()
})
it('bounds retries and allows a still-mounted component to attach on a later show', () => {
  const state = setup()
  state.attach()
  vi.advanceTimersByTime(10_000)
  expect(vi.getTimerCount()).toBe(0)
  const bridge = state.ready()
  state.show()
  expect(bridge.attach).toHaveBeenCalledOnce()
  state.detach()
  expect(bridge.detach).toHaveBeenCalledOnce()
})
