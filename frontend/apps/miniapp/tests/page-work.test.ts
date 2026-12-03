import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from './support/vue-component'
const scope = vi.hoisted(() => ({ change: () => {} }))
vi.mock('../src/features/school-context/context', () => ({ onScopeChange: (callback: () => void) => { scope.change = callback; return () => {} }, invalidateSchool: vi.fn() }))
import { usePage } from '../src/shared/use-page'
afterEach(() => vi.useRealTimers())
it('bounds stalled page work, ignores late completion and permits a new request', async () => {
  vi.useFakeTimers()
  let page!: ReturnType<typeof usePage>
  const mounted = mount(defineComponent({ setup() { page = usePage(); return () => h('view') } }))
  let finish!: () => void
  let accepted = false
  const old = page.run(async current => { await new Promise<void>(resolve => { finish = resolve }); if (current()) accepted = true }, 15000)
  await vi.advanceTimersByTimeAsync(15001)
  await old
  expect(page.busy.value).toBe(false)
  expect(page.error.value).toContain('超时')
  await page.run(async () => {})
  finish(); await Promise.resolve()
  expect(accepted).toBe(false)
  expect(page.error.value).toBe('')
  mounted.unmount()
})
it('cancels hidden work without waiting or overwriting a newer request', async () => {
  let page!: ReturnType<typeof usePage>
  const mounted = mount(defineComponent({ setup() { page = usePage(); return () => h('view') } }))
  const old = page.run(() => new Promise(() => {}))
  page.cancel()
  await old
  expect(page.busy.value).toBe(false)
  await page.run(async () => {})
  expect(page.error.value).toBe('')
  mounted.unmount()
})
