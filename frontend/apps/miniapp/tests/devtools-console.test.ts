import { expect, it, vi } from 'vitest'
import { installDevtoolsWarningFilter } from '../src/shared/devtools-console'

it('filters only the wechat devtools worker realtime action warning', () => {
  const original = vi.fn()
  const target = { warn: original }
  const restore = installDevtoolsWarningFilter(target)
  target.warn('[worker] reportRealtimeAction:fail not support')
  target.warn('[worker] otherApi:fail not support')
  target.warn('[worker] reportRealtimeAction:fail not support', { detail: true })
  expect(original.mock.calls).toEqual([
    ['[worker] otherApi:fail not support'],
    ['[worker] reportRealtimeAction:fail not support', { detail: true }],
  ])
  restore()
  expect(target.warn).toBe(original)
  target.warn('[worker] reportRealtimeAction:fail not support')
  expect(original).toHaveBeenCalledTimes(3)
})
