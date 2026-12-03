import { expect, it } from 'vitest'
import { useHomeDisplay } from '../src/features/operations/use-home-display'
import type { Display } from '../src/features/operations/api'
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(finish => { resolve = finish })
  return { promise, resolve }
}
const value = (id: string): Display => ({ id, server_time: new Date().toISOString(), banners: [], qrcode: null, shortcuts: [], categories: [], config_token: '', customer: { enabled: false } })
it('deduplicates display reads and fences a hidden entry without allowing an old completion to clear the new request', async () => {
  const old = deferred<Display>(), next = deferred<Display>()
  let calls = 0
  const display = useHomeDisplay({ school: () => 'school', user: () => 'user', scope: () => 'scope', load: () => (++calls === 1 ? old.promise : next.promise) })
  const first = display.show()
  expect(display.refresh()).toBe(first)
  await Promise.resolve()
  display.hide()
  const second = display.show()
  await Promise.resolve()
  old.resolve(value('old'))
  await first
  expect(display.snapshot.value).toBeUndefined()
  expect(display.refresh()).toBe(second)
  next.resolve(value('new'))
  await second
  expect(display.snapshot.value?.id).toBe('new')
  expect(calls).toBe(2)
  expect(display.entry.value).toBe(2)
})
