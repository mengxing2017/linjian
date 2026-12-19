import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import { messageTopbarLayout } from '../src/features/direct-messages/topbar-layout'
import { component, findAll, mount, text } from './support/vue-component'

const cleanups: (() => void)[] = []
afterEach(() => { cleanups.splice(0).forEach(cleanup => cleanup()); vi.unstubAllGlobals() })

it('replaces the native message title with custom navigation and preserves pull-down refresh', () => {
  const config = JSON.parse(readFileSync(new URL('../src/pages.json', import.meta.url), 'utf8'))
  expect(config.pages.find((page: { path: string }) => page.path === 'pages/tabs/messages').style).toMatchObject({
    navigationStyle: 'custom', navigationBarTitleText: '消息', enablePullDownRefresh: true,
  })
})

it.each([320, 375, 430])('avoids the native capsule at width %s and moves the filter out when necessary', width => {
  const layout = messageTopbarLayout({ windowWidth: width, statusBarHeight: 47 }, { top: 54, bottom: 86, height: 32, left: width - 93, right: width - 7 })
  expect(layout.statusBarHeight).toBe(47)
  expect(layout.rightInset).toBe(101)
  expect(layout.rowHeight).toBeGreaterThanOrEqual(44)
  expect(layout.totalHeight).toBe(layout.statusBarHeight + layout.rowHeight)
  expect(width - layout.rightInset).toBeLessThan(width - 93)
  expect(layout.filterInHeader).toBe(width >= 375)
})

it('uses safe defaults for invalid device geometry and font settings', () => {
  expect(messageTopbarLayout()).toMatchObject({ statusBarHeight: 24, rowHeight: 44, rightInset: 112, totalHeight: 68, fontScale: 1, filterInHeader: true })
  expect(messageTopbarLayout({ windowWidth: NaN, statusBarHeight: Infinity }, { top: -1 }, NaN)).toEqual(messageTopbarLayout())
  expect(messageTopbarLayout(undefined, undefined, -1).fontScale).toBe(1)
})

it.each([320, 375, 430])('preserves larger touch targets and moves filtering below the header for large fonts at width %s', width => {
  const layout = messageTopbarLayout({ windowWidth: width }, undefined, 24)
  expect(layout.fontScale).toBe(1.5)
  expect(layout.touchHeight).toBe(66)
  expect(layout.rowHeight).toBeGreaterThanOrEqual(66)
  expect(layout.filterInHeader).toBe(false)
  expect(layout.totalHeight).toBe(layout.statusBarHeight + layout.rowHeight)
})

function setup(authorized = true) {
  const allowed = ref(authorized)
  const hooks = { show: [] as (() => void)[], hide: [] as (() => void)[], ready: [] as (() => void)[] }
  const getWindowInfo = vi.fn().mockReturnValue({ windowWidth: 390, statusBarHeight: 47 })
  const getMenuButtonBoundingClientRect = vi.fn().mockReturnValue({ top: 54, bottom: 86, height: 32, left: 297, right: 383 })
  const getAppBaseInfo = vi.fn().mockReturnValue({ hostFontSizeSetting: 16 })
  const onWindowResize = vi.fn(), offWindowResize = vi.fn()
  vi.stubGlobal('uni', { getWindowInfo, getMenuButtonBoundingClientRect, getAppBaseInfo, onWindowResize, offWindowResize })
  const page = component(new URL('../src/pages/tabs/messages.vue', import.meta.url), {
    '@dcloudio/uni-app': { onShow: (callback: () => void) => hooks.show.push(callback), onHide: (callback: () => void) => hooks.hide.push(callback), onReady: (callback: () => void) => hooks.ready.push(callback) },
    '../../features/school-context/theme': { schoolTheme: {} },
    '../../features/direct-messages/topbar-layout': { messageTopbarLayout },
    '../../app/page-lifecycle': { useProtectedScreen: () => ({ screen: shallowRef(), allowed, checking: ref(false), error: ref(''), retry: vi.fn() }) },
    './TabPending.vue': { default: defineComponent({ setup: () => () => h('view', { class: 'page-status' }, '登录状态检查') }) },
    '../../features/direct-messages/MessageCenter.vue': { default: defineComponent({ props: ['topbar'], setup: props => () => h('view', { class: 'screen-layout', layout: props.topbar }) }) },
  })
  const mounted = mount(page)
  cleanups.push(mounted.unmount)
  const layout = () => findAll(mounted.root, node => node.props.class === 'screen-layout')[0]?.props.layout as ReturnType<typeof messageTopbarLayout>
  return { ...mounted, allowed, hooks, getWindowInfo, getMenuButtonBoundingClientRect, getAppBaseInfo, onWindowResize, offWindowResize, layout }
}

it('measures on show and ready, updates on resize, and ignores hidden or unmounted measurements', async () => {
  const page = setup()
  const first = page.layout()
  page.hooks.show.forEach(callback => callback()); await nextTick()
  expect(page.layout()).toMatchObject({ statusBarHeight: 47, rowHeight: 46, totalHeight: 93, rightInset: 101 })
  expect(page.layout()).toBe(first)
  page.hooks.ready.forEach(callback => callback())
  expect(page.getWindowInfo).toHaveBeenCalledTimes(3)
  const resize = page.onWindowResize.mock.calls[0][0]
  page.getWindowInfo.mockReturnValue({ windowWidth: 320, statusBarHeight: 24 })
  page.getMenuButtonBoundingClientRect.mockReturnValue({ top: 28, bottom: 60, height: 32, left: 227, right: 313 })
  resize(); await nextTick()
  expect(page.layout()).toMatchObject({ statusBarHeight: 24, totalHeight: 68, filterInHeader: false })
  page.hooks.hide.forEach(callback => callback())
  resize()
  expect(page.getWindowInfo).toHaveBeenCalledTimes(4)
  page.getAppBaseInfo.mockReturnValue({ hostFontSizeSetting: 24 })
  page.hooks.show.forEach(callback => callback()); await nextTick()
  expect(page.layout()).toMatchObject({ fontScale: 1.5, filterInHeader: false })
  page.unmount()
  expect(page.offWindowResize).toHaveBeenCalledExactlyOnceWith(resize)
  resize()
  expect(page.getWindowInfo).toHaveBeenCalledTimes(5)
})

it('retains the valid first-frame layout if subsequent measurements fail', async () => {
  const page = setup()
  const first = page.layout()
  for (const method of [page.getWindowInfo, page.getMenuButtonBoundingClientRect, page.getAppBaseInfo]) method.mockImplementation(() => { throw new Error('unsupported') })
  page.hooks.show.forEach(callback => callback()); await nextTick()
  expect(page.layout()).toBe(first)
})

it('keeps authentication status below the safe area when the custom header is not yet available', async () => {
  const page = setup(false)
  page.hooks.show.forEach(callback => callback()); await nextTick()
  const status = findAll(page.root, node => node.props.class === 'page-status')[0]
  expect(status.parent!.props.style).toEqual({ paddingTop: '93px' })
  expect(text(page.root)).toBe('登录状态检查')
  expect(page.layout()).toBeUndefined()
})
