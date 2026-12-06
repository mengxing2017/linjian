import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { provideContentClock, useContentClock } from '../src/shared/use-content-clock'
import { formatContentTime } from '../src/shared/content-date'
import { mount, text } from './support/vue-component'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-06T09:55:00+08:00'))
})
afterEach(() => vi.useRealTimers())

const time = defineComponent({
  props: ['published'],
  setup(props) {
    const now = useContentClock()
    return () => h('text', formatContentTime(props.published, new Date(now.value)))
  },
})

const page = defineComponent({
  setup(_, { expose }) {
    const clock = provideContentClock()
    expose({ show: clock.start, hide: clock.stop })
    return () => h('view', [h(time, { published: '2026-12-06T09:54:30+08:00' }), h(time, { published: '2026-12-05T09:55:30+08:00' })])
  },
})

it('shares a single page timer across subscribers and updates both relative thresholds', async () => {
  const mounted = mount(page)
  expect(vi.getTimerCount()).toBe(0)
  expect(text(mounted.root)).toBe('刚刚23小时前')
  mounted.exposed.value.show()
  mounted.exposed.value.show()
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(30000)
  await nextTick()
  expect(text(mounted.root)).toBe('1分钟前12-05 09:55')
  mounted.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('stops while hidden, catches up immediately on return and cleans up idempotently', async () => {
  const mounted = mount(page)
  mounted.exposed.value.show()
  mounted.exposed.value.hide()
  mounted.exposed.value.hide()
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(2 * 3600000)
  await nextTick()
  expect(text(mounted.root)).toBe('刚刚23小时前')
  mounted.exposed.value.show()
  await nextTick()
  expect(text(mounted.root)).toBe('2小时前12-05 09:55')
  expect(vi.getTimerCount()).toBe(1)
  mounted.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('uses a snapshot without secretly creating per-item timers when mounted alone', async () => {
  const mounted = mount(time, { published: '2026-12-06T09:54:30+08:00' })
  expect(text(mounted.root)).toBe('刚刚')
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(120000)
  await nextTick()
  expect(text(mounted.root)).toBe('刚刚')
  mounted.unmount()
})
