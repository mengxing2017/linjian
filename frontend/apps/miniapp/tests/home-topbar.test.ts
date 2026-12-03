import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { homeTopbarLayout } from '../src/shared/home-topbar-layout'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

const topbar = component(new URL('../src/features/school-context/HomeTopbar.vue', import.meta.url), {
  '../../shared/AppIcon.vue': {
    default: defineComponent({ props: ['name', 'size'], setup: props => () => h('view', { class: 'test-icon', name: props.name, size: props.size }) }),
  },
})

it('uses the capsule boundary and keeps the navigation row at least 44 pixels high', () => {
  expect(homeTopbarLayout({ windowWidth: 390, statusBarHeight: 24 }, { top: 28, bottom: 60, height: 32, left: 297, right: 383 })).toEqual({
    statusBarHeight: 24, rowHeight: 44, rightInset: 101, totalHeight: 68,
  })
  const tall = homeTopbarLayout({ windowWidth: 390, statusBarHeight: 47 }, { top: 54, bottom: 86, height: 32, left: 297, right: 383 })
  expect(tall.rowHeight).toBe(46)
  expect(tall.totalHeight).toBe(93)
  expect(homeTopbarLayout({ statusBarHeight: 0 }).statusBarHeight).toBe(0)
  expect(homeTopbarLayout({ safeArea: { top: 47 } }).statusBarHeight).toBe(47)
})

it('falls back safely for missing, non-finite and inconsistent device coordinates', () => {
  const fallback = homeTopbarLayout()
  expect(fallback).toEqual({ statusBarHeight: 24, rowHeight: 44, rightInset: 112, totalHeight: 68 })
  for (const invalid of [NaN, Infinity, -10]) {
    expect(homeTopbarLayout({ windowWidth: invalid, statusBarHeight: invalid })).toEqual(fallback)
  }
  for (const invalid of [
    { top: 0, bottom: 32, height: 32, left: 297, right: 383 },
    { top: 28, bottom: 600, height: 32, left: 297, right: 383 },
    { top: 28, bottom: 60, height: 32, left: 297, right: 500 },
    { top: 28, bottom: 60, height: 32, left: NaN, right: 383 },
    { top: 28, bottom: 60, height: 32, left: 383, right: 297 },
  ]) expect(homeTopbarLayout({ windowWidth: 390, statusBarHeight: 24 }, invalid)).toEqual(fallback)
  const narrow = homeTopbarLayout({ windowWidth: 180 })
  expect(180 - narrow.rightInset - 12).toBeGreaterThanOrEqual(44)
})

it('renders an adjacent accessible search control and reacts to school changes without media', async () => {
  const search = vi.fn()
  const mounted = mount(topbar, { school: { short_name: '简称', name: '完整校名' }, layout: homeTopbarLayout(), onSearch: search })
  expect(text(mounted.root)).toBe('简称')
  const button = findAll(mounted.root, target => target.type === 'button')[0]
  expect(button.props['aria-label']).toBe('搜索帖子')
  expect(button.props['hover-class']).toBe('home-topbar-search-pressed')
  const icon = findAll(button, target => target.props.class === 'test-icon')[0]
  expect(icon.props).toMatchObject({ name: 'search', size: 44 })
  tap(icon)
  expect(search).toHaveBeenCalledOnce()
  mounted.props.school = { name: '长校名'.repeat(50) }
  await nextTick()
  expect(text(mounted.root)).toBe('长校名'.repeat(50))
  mounted.props.school = undefined
  await nextTick()
  expect(text(mounted.root)).toBe('校园社区')
  expect(findAll(mounted.root, target => target.type === 'image')).toHaveLength(0)
  mounted.unmount()
})

function pageSetup() {
  const show: (() => void)[] = []
  const hide: (() => void)[] = []
  const ready: (() => void)[] = []
  const allowed = ref(true)
  const schoolContext = reactive<{ school: { name: string; short_name?: string } | undefined }>({ school: { name: '当前学校' } })
  const navigate = vi.fn()
  const info = vi.fn(() => ({ windowWidth: 390, statusBarHeight: 47 }))
  const system = vi.fn(() => ({ windowWidth: 320, statusBarHeight: 20 }))
  const capsule = vi.fn(() => ({ top: 54, bottom: 86, height: 32, left: 297, right: 383 }))
  const onResize = vi.fn()
  const offResize = vi.fn()
  vi.stubGlobal('uni', { getWindowInfo: info, getSystemInfoSync: system, getMenuButtonBoundingClientRect: capsule, onWindowResize: onResize, offWindowResize: offResize })
  const page = component(new URL('../src/pages/index/index.vue', import.meta.url), {
    '../../shared/PageStatus.vue': { default: defineComponent({ setup: () => () => h('view') }) },
    '@dcloudio/uni-app': { onShow: (callback: () => void) => show.push(callback), onHide: (callback: () => void) => hide.push(callback), onReady: (callback: () => void) => ready.push(callback) },
    '../../features/school-context/theme': { schoolTheme: '' },
    '../../features/school-context/context': { schoolContext },
    '../../features/school-context/HomeTopbar.vue': { default: topbar },
    '../../shared/home-topbar-layout': { homeTopbarLayout },
    '../../shared/use-page': { navigate },
    '../../app/page-lifecycle': { useProtectedScreen: () => ({ screen: ref(), allowed }) },
    '../../features/community/Feed.vue': { default: defineComponent({ setup: () => () => h('view', { class: 'test-feed' }) }) },
  })
  const mounted = mount(page)
  return { mounted, allowed, schoolContext, navigate, info, system, capsule, onResize, offResize, show: () => show.forEach(callback => callback()), hide: () => hide.forEach(callback => callback()), ready: () => ready.forEach(callback => callback()) }
}

it('assembles one topbar and one spacer, navigates to ordinary search and tracks school scope', async () => {
  const state = pageSetup()
  state.show()
  state.ready()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
  const spacer = () => findAll(state.mounted.root, target => target.props.class === 'home-topbar-spacer')
  expect(spacer()).toHaveLength(1)
  expect(spacer()[0].props.style).toEqual({ height: '93px' })
  expect(findAll(state.mounted.root, target => target.props.class === 'home-topbar')).toHaveLength(1)
  const button = () => findAll(state.mounted.root, target => target.props['aria-label'] === '搜索帖子')[0]
  tap(button())
  expect(state.navigate).toHaveBeenCalledExactlyOnceWith('/pages/index/search')
  state.schoolContext.school = undefined
  await nextTick()
  expect(text(state.mounted.root)).toBe('校园社区')
  state.schoolContext.school = { name: '另一学校', short_name: '新校' }
  await nextTick()
  expect(text(state.mounted.root)).toBe('新校')
  state.allowed.value = false
  await nextTick()
  expect(text(state.mounted.root)).toBe('校园社区')
  expect(findAll(state.mounted.root, target => target.props.class === 'test-feed')).toHaveLength(0)
  tap(button())
  expect(state.navigate).toHaveBeenCalledOnce()
  state.mounted.unmount()
})

it('defers remeasure off the show critical path and ignores hidden or unmounted callbacks', async () => {
  const state = pageSetup()
  const resize = state.onResize.mock.calls[0][0] as () => void
  const flush = () => new Promise(resolve => setTimeout(resolve, 0))
  state.show()
  state.hide()
  resize()
  state.ready()
  expect(state.info).not.toHaveBeenCalled()
  const button = findAll(state.mounted.root, target => target.props['aria-label'] === '搜索帖子')[0]
  tap(button)
  expect(state.navigate).not.toHaveBeenCalled()
  state.info.mockReturnValue({ windowWidth: 320, statusBarHeight: 20 })
  state.capsule.mockReturnValue({ top: 24, bottom: 56, height: 32, left: 227, right: 313 })
  state.show()
  resize()
  await flush()
  await nextTick()
  expect(findAll(state.mounted.root, target => target.props.class === 'home-topbar-spacer')[0].props.style).toEqual({ height: '64px' })
  state.mounted.unmount()
  expect(state.offResize).toHaveBeenCalledExactlyOnceWith(resize)
  resize()
  await flush()
  expect(state.info).toHaveBeenCalledOnce()
})

it('uses legacy window info or safe defaults when device APIs fail', async () => {
  const state = pageSetup()
  state.info.mockImplementation(() => { throw new Error('unsupported') })
  state.capsule.mockImplementation(() => { throw new Error('unsupported') })
  state.show()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
  const spacer = () => findAll(state.mounted.root, target => target.props.class === 'home-topbar-spacer')[0]
  expect(spacer().props.style).toEqual({ height: '64px' })
  state.system.mockImplementation(() => { throw new Error('unsupported') })
  ;(state.onResize.mock.calls[0][0] as () => void)()
  state.show()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
  expect(spacer().props.style).toEqual({ height: '68px' })
  state.mounted.unmount()
})

it('limits custom top navigation to the home page and preserves native navigation elsewhere', () => {
  const config = JSON.parse(readFileSync(new URL('../src/pages.json', import.meta.url), 'utf8'))
  expect(config.pages.filter((page: { style: { navigationStyle?: string } }) => page.style.navigationStyle === 'custom').map((page: { path: string }) => page.path)).toEqual(['pages/index/index'])
  expect(config.globalStyle.navigationStyle).toBeUndefined()
  expect(config.pages[0].style.enablePullDownRefresh).toBe(true)
})

it('coalesces initial show and ready and reuses layout until resize', async () => {
  const state = pageSetup()
  state.show(); state.ready(); state.show()
  expect(state.info).not.toHaveBeenCalled()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(state.info).toHaveBeenCalledOnce()
  state.hide(); state.show(); state.ready()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(state.info).toHaveBeenCalledOnce()
  state.mounted.unmount()
})
