import { expect, it, vi } from 'vitest'
import { nativeHome } from './support/native-home'

const emptyDisplay = () => ({ server_time: new Date().toISOString(), banners: [], home_popups: [] })

it('finishes native home activation with an empty display while the display request is still pending', async () => {
  let resolve!: (value: ReturnType<typeof emptyDisplay>) => void
  const load = vi.fn(() => new Promise(resolveValue => { resolve = resolveValue }))
  const home = nativeHome(load)
  try {
    await home.settle()
    const initial = home.patches
    const showing = home.screen.show()
    await home.settle()
    expect(home.guardHit).toBe(false)
    expect(home.patches - initial).toBeLessThan(10)
    expect(load).toHaveBeenCalledOnce()
    // The render queue must yield to timers even before the API resolves.
    await new Promise(resolveTimer => setTimeout(resolveTimer, 0))
    resolve(emptyDisplay())
    await showing; await home.settle()
    expect(home.guardHit).toBe(false)
    expect(home.errors).toEqual([])
    home.screen.hide(); await home.settle()
    expect(home.guardHit).toBe(false)
  } finally { home.dispose() }
})

it('updates configured banners and returns to an empty display without native feedback', async () => {
  const load = vi.fn().mockResolvedValueOnce({ ...emptyDisplay(), banners: [{ id: 'one', active: true, image_url: '/one' }] }).mockResolvedValueOnce(emptyDisplay())
  const home = nativeHome(load)
  try {
    await home.settle()
    await home.screen.show(); await home.settle()
    expect(home.guardHit).toBe(false)
    const banner = [...home.mounted.children.values()][0]
    expect(banner.instance.props.banners).toHaveLength(1)
    await home.screen.refresh(); await home.settle()
    expect(banner.instance.props.banners).toEqual([])
    expect(load).toHaveBeenCalledTimes(2)
    expect(home.guardHit).toBe(false)
    expect(home.errors).toEqual([])
  } finally { home.dispose() }
})
