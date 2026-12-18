import { expect, it, vi } from 'vitest'
import { installDevtoolsWarningFilter } from '../src/shared/devtools-console'

it('filters only known wechat internal console warnings', () => {
  const original = vi.fn()
  const target = { warn: original }
  const restore = installDevtoolsWarningFilter(target)
  target.warn('[worker] reportRealtimeAction:fail not support')
  target.warn('[directAdHostInvoke] WeixinJSBridge.on unavailable, stop binding retries')
  target.warn('[worker] otherApi:fail not support')
  target.warn('[directAdHostInvoke] WeixinJSBridge.invoke unavailable, drop pending events')
  target.warn('[worker] reportRealtimeAction:fail not support', { detail: true })
  expect(original.mock.calls).toEqual([
    ['[worker] otherApi:fail not support'],
    ['[directAdHostInvoke] WeixinJSBridge.invoke unavailable, drop pending events'],
    ['[worker] reportRealtimeAction:fail not support', { detail: true }],
  ])
  restore()
  expect(target.warn).toBe(original)
  target.warn('[directAdHostInvoke] WeixinJSBridge.on unavailable, stop binding retries')
  expect(original).toHaveBeenCalledTimes(4)
})
