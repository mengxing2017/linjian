import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { homeTopbarLayout } from '../src/shared/home-topbar-layout'
import * as imageDisplay from '../src/shared/use-avatar-display'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

const brandingFile = vi.fn(async (school: string, purpose: string, revision: number) => `/linjian-test/${school}-${purpose}-${revision}.img`)
const brand = component(new URL('../src/features/school-context/BrandImage.vue', import.meta.url), {
  './branding': { brandingFile, releaseBranding: vi.fn(), retainBranding: () => false, invalidateBranding: vi.fn() },
  './context': { onScopeChange: () => () => {}, scopeKey: () => 'test-scope' },
  '../../shared/use-avatar-display': imageDisplay,
})
const topbar = component(new URL('../src/features/school-context/HomeTopbar.vue', import.meta.url), {
  './BrandImage.vue': { default: brand },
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

function pageSetup(unavailable = false, windowHeight?: number) {
  const show: (() => void)[] = []
  const hide: (() => void)[] = []
  const ready: (() => void)[] = []
  const scroll: ((event: { scrollTop: number }) => void)[] = []
  const allowed = ref(true)
  const schoolContext = reactive<{ loaded: boolean; school?: { name: string; short_name?: string; id?: string; revision?: number; logo_url?: string | null } }>({ loaded: true, school: { name: '当前学校' } })
  const session = reactive({ ready: true, user: { id: 'account', bound_school_id: 'bound-school' } })
  const cachedDisplay = ref<{ name: string; logo: boolean; revision: number }>()
  const navigate = vi.fn()
  const info = vi.fn((): { windowWidth: number; statusBarHeight: number; windowHeight?: number } => ({ windowWidth: 390, statusBarHeight: 47, windowHeight }))
  const system = vi.fn(() => ({ windowWidth: 320, statusBarHeight: 20 }))
  const capsule = vi.fn(() => ({ top: 54, bottom: 86, height: 32, left: 297, right: 383 }))
  if (unavailable) for (const measure of [info, capsule]) measure.mockImplementation(() => { throw new Error('unsupported') })
  const onResize = vi.fn()
  const offResize = vi.fn()
  const pageScrollTo = vi.fn()
  vi.stubGlobal('uni', { pageScrollTo, getWindowInfo: info, getSystemInfoSync: system, getMenuButtonBoundingClientRect: capsule, onWindowResize: onResize, offWindowResize: offResize })
  const page = component(new URL('../src/pages/tabs/home.vue', import.meta.url), {
    './TabPending.vue': { default: defineComponent({ setup: () => () => h('view') }) },
    '@dcloudio/uni-app': { onPageScroll: (callback: (event: { scrollTop: number }) => void) => scroll.push(callback), onShow: (callback: () => void) => show.push(callback), onHide: (callback: () => void) => hide.push(callback), onReady: (callback: () => void) => ready.push(callback) },
    '../../features/school-context/theme': { schoolThemeStyle: () => '' },
    '../../features/school-context/school-display-cache': { visibleSchoolDisplay: () => cachedDisplay.value },
    '../../features/identity/session': { session },
    '../../features/school-context/context': { schoolContext },
    '../../features/school-context/HomeTopbar.vue': { default: topbar },
    '../../shared/home-topbar-layout': { homeTopbarLayout },
    '../../shared/use-page': { navigate },
    '../../app/page-lifecycle': { useProtectedScreen: () => ({ screen: ref(), allowed }) },
    '../../features/community/Feed.vue': { default: defineComponent({ props: ['stickyTop', 'showBackTop', 'returningTop'], emits: ['backTop'], setup: (props, { emit }) => () => h('view', { class: 'test-feed', 'data-sticky-top': props.stickyTop }, props.showBackTop ? [h('button', { 'aria-label': '回到顶部', disabled: props.returningTop, onTap: () => emit('backTop') })] : []) }) },
  })
  const mounted = mount(page)
  return { mounted, allowed, schoolContext, session, cachedDisplay, navigate, info, system, capsule, onResize, offResize, pageScrollTo, scroll: (scrollTop: number) => scroll.forEach(callback => callback({ scrollTop })), show: () => show.forEach(callback => callback()), hide: () => hide.forEach(callback => callback()), ready: () => ready.forEach(callback => callback()) }
}

it('shows a configured bound-school logo before the title and removes its slot when unconfigured', async () => {
  brandingFile.mockClear()
  const { mounted, schoolContext, session, cachedDisplay, allowed } = pageSetup()
  const logo = () => findAll(mounted.root, node => String(node.props.class).split(' ').includes('home-topbar-logo'))
  const images = () => findAll(mounted.root, node => node.type === 'image')
  const school = { id: 'bound-school', name: '当前学校', revision: 3, logo_url: '/configured-logo' }
  schoolContext.loaded = false
  cachedDisplay.value = { name: '缓存校名', logo: true, revision: 2 }
  await nextTick()
  expect(text(mounted.root)).toContain('缓存校名')
  expect(logo()).toHaveLength(0)
  expect(brandingFile).not.toHaveBeenCalled()

  cachedDisplay.value = undefined
  schoolContext.school = school
  schoolContext.loaded = true
  await nextTick()
  await Promise.resolve()
  await nextTick()
  expect(brandingFile).toHaveBeenCalledExactlyOnceWith('bound-school', 'logo', 3, expect.any(Object))
  const row = findAll(mounted.root, node => node.props.class === 'home-topbar-row')[0]
  expect(row.children[0]).toBe(logo()[0])
  expect(row.children[1].props.class).toBe('home-topbar-title')
  expect(logo()[0].props['aria-hidden']).toBe('true')
  expect(images().map(node => node.props.src)).toEqual(['/linjian-test/bound-school-logo-3.img'])
  ;(images()[0].props.onLoad as () => void)()
  await nextTick()
  expect(text(mounted.root)).toBe('当前学校')

  schoolContext.school = { ...school, revision: 4, logo_url: null }
  await nextTick()
  expect(logo()).toHaveLength(0)
  expect(images()).toHaveLength(0)
  expect(text(mounted.root)).toBe('当前学校')

  session.user.bound_school_id = 'another-school'
  schoolContext.school = school
  await nextTick()
  expect(logo()).toHaveLength(0)
  expect(brandingFile).toHaveBeenCalledOnce()
  allowed.value = false
  await nextTick()
  expect(logo()).toHaveLength(0)
  mounted.unmount()
})

it('passes measured navigation height and returns to absolute top without reloading the feed', async () => {
  const state = pageSetup()
  state.show()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
  const feed = findAll(state.mounted.root, node => node.props.class === 'test-feed')[0]
  expect(feed.props['data-sticky-top']).toBe(93)
  const back = () => findAll(state.mounted.root, node => node.props['aria-label'] === '回到顶部')
  state.scroll(479); await nextTick()
  expect(back()).toHaveLength(0)
  state.scroll(480); await nextTick()
  expect(back()).toHaveLength(1)
  tap(back()[0]); tap(back()[0])
  expect(state.pageScrollTo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ scrollTop: 0, duration: 250 }))
  expect(findAll(state.mounted.root, node => node.props.class === 'test-feed')[0]).toBe(feed)
  state.scroll(0); await nextTick()
  expect(back()).toHaveLength(0)
  state.scroll(800); state.hide(); state.scroll(900); await nextTick()
  expect(back()).toHaveLength(0)
  state.show(); await nextTick()
  expect(back()).toHaveLength(1)
  state.allowed.value = false; await nextTick()
  expect(back()).toHaveLength(0)
  state.mounted.unmount()
})

it('uses the window-based threshold and honors reduced motion', async () => {
  const state = pageSetup(false, 900)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  state.show()
  await new Promise(resolve => setTimeout(resolve, 0))
  const back = () => findAll(state.mounted.root, node => node.props['aria-label'] === '回到顶部')
  state.scroll(719); await nextTick()
  expect(back()).toHaveLength(0)
  state.scroll(720); await nextTick()
  tap(back()[0])
  expect(state.pageScrollTo).toHaveBeenCalledWith(expect.objectContaining({ duration: 0 }))
  state.mounted.unmount()
})

it('restores the actual page offset on show and ignores measurements delivered after hiding', async () => {
  const state = pageSetup()
  const callbacks: ((result: { scrollTop: number }) => void)[] = []
  const query = { selectViewport: vi.fn(), scrollOffset: vi.fn((callback: (result: { scrollTop: number }) => void) => { callbacks.push(callback); return query }), exec: vi.fn() }
  query.selectViewport.mockReturnValue(query)
  Object.assign(uni, { createSelectorQuery: () => query })
  const back = () => findAll(state.mounted.root, node => node.props['aria-label'] === '回到顶部')
  state.show()
  state.hide()
  callbacks[0]({ scrollTop: 900 })
  await nextTick()
  expect(back()).toHaveLength(0)
  state.show()
  callbacks[1]({ scrollTop: 900 })
  await nextTick()
  expect(back()).toHaveLength(1)
  tap(back()[0])
  state.pageScrollTo.mock.calls[0][0].complete()
  await nextTick()
  expect(back()[0].props.disabled).toBe(false)
  state.mounted.unmount()
  callbacks[1]({ scrollTop: 1200 })
})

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
  expect(state.info).toHaveBeenCalledOnce()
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
  expect(state.info).toHaveBeenCalledTimes(2)
})

it('uses safe defaults when device APIs fail', async () => {
  const state = pageSetup(true)
  state.show()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
  const spacer = () => findAll(state.mounted.root, target => target.props.class === 'home-topbar-spacer')[0]
  expect(spacer().props.style).toEqual({ height: '68px' })
  state.system.mockImplementation(() => { throw new Error('unsupported') })
  ;(state.onResize.mock.calls[0][0] as () => void)()
  state.show()
  await new Promise(resolve => setTimeout(resolve, 0))
  await nextTick()
  expect(spacer().props.style).toEqual({ height: '68px' })
  state.mounted.unmount()
})

it('limits custom top navigation to home and messages and preserves native navigation elsewhere', () => {
  const config = JSON.parse(readFileSync(new URL('../src/pages.json', import.meta.url), 'utf8'))
  expect(config.pages.filter((page: { style: { navigationStyle?: string } }) => page.style.navigationStyle === 'custom').map((page: { path: string }) => page.path)).toEqual(['pages/tabs/home', 'pages/tabs/messages'])
  expect(config.globalStyle.navigationStyle).toBeUndefined()
  expect(config.pages[0].style.enablePullDownRefresh).toBe(true)
})

it('coalesces initial show and ready and reuses layout until resize', async () => {
  const state = pageSetup()
  state.show(); state.ready(); state.show()
  expect(state.info).toHaveBeenCalledOnce()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(state.info).toHaveBeenCalledOnce()
  state.hide(); state.show(); state.ready()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(state.info).toHaveBeenCalledOnce()
  state.mounted.unmount()
})
