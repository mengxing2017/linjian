import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createHotPosts } from '../src/features/community/use-hot-posts'
import * as icons from '../src/shared/icons'
import * as iconVisual from '../src/features/operations/icon-visual'
import { isPersonallyHidden } from '../src/features/community/api'
import * as feedCopy from '../src/features/community/post-feed-card'
import * as authorNavigation from '../src/features/community/user-home-navigation'
import * as contentDate from '../src/shared/content-date'
import * as sharing from '../src/features/community/sharing'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
const icon = defineComponent({ setup: () => () => h('text') })
const empty = defineComponent({ setup: () => () => h('view') })
async function settle() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}

it('puts search in the compact header without offering school switching', () => {
  const header = component(
    new URL('../src/features/school-context/SchoolHeader.vue', import.meta.url),
    {
      '../../shared/AppIcon.vue': { default: icon },
      './BrandImage.vue': { default: empty },
      './branding': {
        defaultTheme: {
          theme_primary: '#5b8ff9',
          theme_secondary: '#48c5bd',
          theme_text_color: '#fff',
        },
        themeColor: (value: string, fallback: string) => value || fallback,
      },
      '@linjian/china-regions': { formatRegion: () => '测试地区' },
    },
  )
  const search = vi.fn()
  const school = { id: 'school', name: '非常长的学校全称'.repeat(10), revision: 1 }
  const mounted = mount(header, {
    school,
    compact: true,
    searchable: true,
    onSearch: search,
  })
  tap(findAll(mounted.root, (target) => target.props['aria-label'] === '搜索帖子')[0])
  expect(findAll(mounted.root, (target) => target.props['aria-label'] === '选择学校')).toHaveLength(0)
  expect(search).toHaveBeenCalledOnce()
  expect(text(mounted.root)).toContain(school.name)
  mounted.unmount()
  const group = vi.fn()
  const withActions = mount(defineComponent({
    setup: () => () => h(header, { school, compact: true, searchable: true, onSearch: search }, {
      actions: () => h('button', { 'aria-label': '查看本校群二维码', onTap: group }, '本校群'),
    }),
  }))
  const actions = findAll(withActions.root, target => target.props.class === 'school-brand-actions')[0]
  const buttons = findAll(actions, target => target.type === 'button')
  expect(buttons.map(button => button.props['aria-label'])).toEqual(['查看本校群二维码', '搜索帖子'])
  tap(buttons[0]); tap(buttons[1])
  expect(group).toHaveBeenCalledOnce()
  expect(search).toHaveBeenCalledTimes(2)
  expect(text(withActions.root)).toContain(school.name)
  withActions.unmount()
  const regular = mount(header, { school })
  expect(findAll(regular.root, (target) => target.type === 'button')).toHaveLength(0)
  expect(findAll(regular.root, target => target.props.class === 'school-brand-actions')).toHaveLength(0)
  expect(
    findAll(regular.root, (target) => String(target.props.class).includes('school-brand-compact')),
  ).toHaveLength(0)
  regular.unmount()
})

it('shows graded flame icons and auto-scrolls every hot post without playback controls', async () => {
  vi.useFakeTimers()
  let board!: ReturnType<typeof createHotPosts>
  const read = vi
    .fn()
    .mockResolvedValue({
      items: Array.from({ length: 10 }, (_, index) => ({
        id: `post-${index}`,
        school_id: 'school',
        rank: index + 1,
        display_label: `标题${index}`,
        like_count: 3,
        comment_count: 0,
      })),
      meta: { period: 'week', enabled_periods: ['week'] },
    })
  const cardIcon = component(new URL('../src/shared/AppIcon.vue', import.meta.url), { './icons': icons })
  const actions = component(new URL('../src/features/community/post-presentation/post-actions/PostActions.vue', import.meta.url), {
    '../../../../shared/AppIcon.vue': { default: cardIcon }, '../../sharing': sharing,
  })
  const card = component(new URL('../src/features/community/post-presentation/post-card/PostCard.vue', import.meta.url), {
    '../../user-home-navigation': authorNavigation,
    '../../api': { isPersonallyHidden }, '../../post-feed-card': feedCopy, '../../../../shared/content-date': contentDate,
    '../../AuthorAvatar.vue': { default: empty }, '../../../media/PostGallery.vue': { default: empty },
    '../../../../shared/AppIcon.vue': { default: cardIcon }, '../post-actions/PostActions.vue': { default: actions },
  })
  const hotPosts = component(new URL('../src/features/community/HotPosts.vue', import.meta.url), {
    './post-presentation/post-card/PostCard.vue': { default: card },
    './api': { communityApi: { hotRanking: read } },
    './use-hot-posts': {
      createHotPosts: (env: Parameters<typeof createHotPosts>[0]) => {
        board = createHotPosts(env)
        return board
      },
    },
    './post-invalidations': { onPostInvalidated: () => vi.fn() },
    '../school-context/context': { schoolContext: { id: 'school' }, scopeKey: () => 'scope' },
    '../identity/session': { session: { user: { id: 'user' } } },
    '../../shared/use-page': { handlePageError: vi.fn(), navigate: vi.fn() },
  })
  const mounted = mount(hotPosts, { active: true, eligible: true })
  await settle()
  expect(read).toHaveBeenCalledWith('school', 'default', expect.anything())
  expect(findAll(mounted.root, (target) => target.type === 'swiper-item')).toHaveLength(10)
  expect(findAll(mounted.root, (target) => target.type === 'swiper')[0].props.style).toEqual({
    height: '44px',
  })
  const flames = findAll(mounted.root, target => target.type === 'image' && String(target.props.src).includes('hotfill'))
  expect(flames.map(flame => flame.props.src)).toEqual([
    '/static/icons/hotfill-first.png', '/static/icons/hotfill-second.png', '/static/icons/hotfill-third.png',
    ...Array(7).fill('/static/icons/hotfill-neutral.png'),
  ])
  expect(text(mounted.root)).toContain('赞 3评论')
  expect(text(mounted.root)).not.toContain('评论 0')
  expect(text(mounted.root)).not.toMatch(/暂停播放|继续播放/)
  expect(board.autoplay.value).toBe(true)
  expect(findAll(mounted.root, target => target.type === 'swiper')[0].props.autoplay).toBe(true)
  const expand = findAll(
    mounted.root,
    (target) => target.type === 'button' && text(target) === '展开',
  )[0]
  tap(expand)
  await nextTick()
  expect(findAll(mounted.root, (target) => target.type === 'swiper-item')).toHaveLength(4)
  expect(findAll(mounted.root, (target) => target.type === 'swiper')[0].props.style).toEqual({
    height: '132px',
  })
  expect(board.autoplay.value).toBe(true)
  const collapse = findAll(
    mounted.root,
    (target) => target.type === 'button' && text(target) === '收起',
  )[0]
  tap(collapse)
  await nextTick()
  expect(board.rowsPerPage.value).toBe(1)
  mounted.props.active = false
  await nextTick()
  expect(board.items.value).toHaveLength(10)
  expect(findAll(mounted.root, target => target.type === 'swiper-item')).toHaveLength(10)
  expect(board.autoplay.value).toBe(false)
  mounted.props.eligible = false
  await nextTick()
  expect(findAll(mounted.root, target => target.type === 'swiper-item')).toHaveLength(0)
  mounted.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('reserves one of four shortcut slots for all services and records impressions only for displayed entries', async () => {
  const featured = Array.from({ length: 6 }, (_, index) => ({
    id: `item-${index}`,
    title: `服务${index}`,
    subtitle: '详细说明',
    icon_visual: { version: 2, asset_key: 'shop', tone: 'rose' },
    action: { kind: 'internal_page' },
    ends_at: null,
  }))
  const catalog = vi
    .fn()
    .mockResolvedValue({ server_time: new Date().toISOString(), items: featured, featured })
  const metric = vi.fn().mockResolvedValue(undefined)
  const serviceIcon = component(new URL('../src/features/operations/ServiceIcon.vue', import.meta.url), { './icon-visual': iconVisual })
  const navigateTo = vi.fn(),
    disconnect = vi.fn()
  vi.stubGlobal('uni', {
    navigateTo,
    createIntersectionObserver: () => ({
      relativeToViewport() {
        return this
      },
      observe: (_selector: string, callback: (result: { intersectionRatio: number }) => void) =>
        callback({ intersectionRatio: 1 }),
      disconnect,
    }),
  })
  const shortcuts = component(
    new URL('../src/features/operations/HomeShortcuts.vue', import.meta.url),
    {
      './api': { serviceApi: { catalog } },
      '../school-context/context': {
        schoolContext: { id: 'school' },
        scopeKey: () => 'scope',
        onScopeChange: () => vi.fn(),
      },
      '../identity/session': { session: { user: { id: 'user' } } },
      './ServiceIcon.vue': { default: serviceIcon },
      './ServiceNavigationPanel.vue': { default: empty },
      './service-navigation': { createServiceNavigation: () => ({ reset: vi.fn(), prefetch: vi.fn() }) },
      './banner-actions': { executeBannerAction: vi.fn() },
      './policy': { uuid: () => 'event' },
      './service-metrics': { sendServiceEvent: metric },
    },
  )
  const mounted = mount(shortcuts)
  await mounted.exposed.value.show()
  await nextTick()
  const buttons = findAll(mounted.root, (target) => target.type === 'button')
  expect(buttons).toHaveLength(4)
  expect(findAll(mounted.root, target => target.type === 'image').map(target => target.props.src)).toEqual([
    ...Array(3).fill('/static/operation-icons/v2/shop.png'), '/static/operation-icons/v2/grid.png',
  ])
  expect(text(mounted.root)).not.toContain('详细说明')
  expect(text(mounted.root)).not.toContain('服务3')
  tap(buttons[3])
  expect(navigateTo).toHaveBeenCalledWith({ url: '/pages/operations/services' })
  await settle()
  expect(metric).toHaveBeenCalledTimes(3)
  expect(metric.mock.calls.map((call) => call[1].resource_id)).toEqual([
    'item-0',
    'item-1',
    'item-2',
  ])
  await mounted.exposed.value.refresh()
  expect(catalog).toHaveBeenCalledTimes(2)
  mounted.unmount()
  expect(disconnect).toHaveBeenCalledTimes(3)
})
