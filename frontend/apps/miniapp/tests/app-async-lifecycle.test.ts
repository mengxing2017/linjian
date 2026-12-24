import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { component, mount } from './support/vue-component'
import { createTabbarBootstrap } from '../src/app/tabbar-bootstrap'
import { createNotificationSummary } from '../src/features/community/notification-summary'
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it('cancels initialization and badge work on hide, including a late session restore', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  let launch!: () => void, show!: () => void, hide!: () => void
  let finishRestore!: () => void
  const restore = new Promise<void>(resolve => { finishRestore = resolve })
  const read = vi.fn().mockReturnValue(new Promise(() => {}))
  const summary = createNotificationSummary({ scope: () => ({ key: 'account', school: '' }), read, failure: vi.fn() })
  let app: object | undefined
  const homeForeground = { backgroundCount: 0 }
  vi.stubGlobal('getApp', () => app)
  vi.stubGlobal('getCurrentPages', () => [{ route: 'pages/tabs/home' }])
  const installTabbar = vi.fn()
  const directSummary = { resume: vi.fn(), pause: vi.fn() }, directPoll = { start: vi.fn(), stop: vi.fn() }
  const directMessageAvailability = { start: vi.fn(), stop: vi.fn() }
  const application = component(new URL('../src/App.vue', import.meta.url), {
    '@dcloudio/uni-app': { onLaunch: (fn: () => void) => { launch = fn }, onShow: (fn: () => void) => { show = fn }, onHide: (fn: () => void) => { hide = fn } },
    './features/site/state': { siteState: { restore: vi.fn(), settings: ref() }, showSiteSettings: vi.fn(), hideSiteSettings: vi.fn() },
    './app/credentials': { credentials: { restore: vi.fn() } },
    './app/home-foreground': { homeForeground },
    './app/tabbar': { installTabbar },
    './app/tabbar-bootstrap': { createTabbarBootstrap },
    './app/telemetry': { telemetryQueue: { snapshot: vi.fn() } },
    './features/community/notification-state': { notificationSummary: summary },
    './features/direct-messages/summary': { directMessageSummary: directSummary, directMessageSummaryPoll: directPoll },
    './features/direct-messages/availability': { directMessageAvailability },
    './features/identity/session': { restoreSession: () => restore },
    './shared/performance': { performanceSnapshot: vi.fn() },
    './features/media/files': { imageCacheSnapshot: vi.fn() },
    './shared/page-performance': { pagePerformanceSnapshot: vi.fn() },
  })
  const mounted = mount({ ...application, render: () => null })
  try {
    launch(); show()
    expect(directMessageAvailability.start).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(1)
    hide()
    expect(directMessageAvailability.stop).toHaveBeenCalledOnce()
    expect(homeForeground.backgroundCount).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
    finishRestore()
    await vi.advanceTimersByTimeAsync(0)
    expect(read).not.toHaveBeenCalled()
    expect(directPoll.start).not.toHaveBeenCalled()
    app = {}
    show()
    await vi.advanceTimersByTimeAsync(0)
    expect(installTabbar).toHaveBeenCalledOnce()
    expect(read).toHaveBeenCalledOnce()
    expect(directPoll.start).toHaveBeenCalledOnce()
    hide()
    expect(read.mock.calls[0][1].aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
    expect(summary.state.busy).toBe(false)
    expect(directSummary.pause).toHaveBeenCalledTimes(2)
  } finally { summary.pause(); mounted.unmount() }
})
