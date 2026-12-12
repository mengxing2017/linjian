import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { isPersonallyHidden, foldedPost, type CommunityPost, type Comment } from '../src/features/community/api'
import * as contentDate from '../src/shared/content-date'
import * as feedCopy from '../src/features/community/post-feed-card'
import * as sharing from '../src/features/community/sharing'
import { provideContentClock } from '../src/shared/use-content-clock'
import { component, findAll, mount, text } from './support/vue-component'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-06T09:55:00+08:00'))
  vi.stubGlobal('uni', {})
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

const blank = defineComponent({ setup: () => () => h('view') })
const gallerySetup = vi.fn()
const gallery = defineComponent({ setup: () => { gallerySetup(); return () => h('view', { class: 'test-gallery' }) } })
const dependencies = {
  './api': { isPersonallyHidden },
  '../../shared/content-date': contentDate,
  './AuthorAvatar.vue': { default: blank },
  '../../shared/AppIcon.vue': { default: blank },
}
const card = component(new URL('../src/features/community/PostFeedCard.vue', import.meta.url), {
  ...dependencies, './post-feed-card': feedCopy, './sharing': sharing, '../media/PostGallery.vue': { default: gallery },
})
const comment = component(new URL('../src/pages/index/features/community/CommentItem.vue', import.meta.url), {
  ...dependencies, './user-home-navigation': { openUserHome: vi.fn() },
})

it('ticks posts, root comments and replies together without remounting media or changing publication time', async () => {
  const published = '2026-12-06T09:54:30+08:00'
  const post = ref({ id: 'post', author_name: '作者', content: '正文', images: ['private'], tags: [], display_published_at: published, like_count: 0, comment_count: 2 } as unknown as CommunityPost)
  const item = { id: 'comment', author_id: 'author', author_name: '作者', content: '评论', created_at: published, audit_status: 'approved', visibility: 'visible' } as Comment
  const page = defineComponent({ setup(_, { expose }) {
    const clock = provideContentClock()
    expose({ show: clock.start, hide: clock.stop })
    return () => h('view', [
      h(card, { post: post.value, school: 'school' }),
      h(comment, { item, busy: false, canInteract: true }),
      h(comment, { item: { ...item, id: 'reply', parent_id: item.id }, busy: false, canInteract: true }),
    ])
  } })
  const mounted = mount(page)
  mounted.exposed.value.show()
  const dates = () => findAll(mounted.root, node => ['feed-time', 'comment-date'].includes(String(node.props.class)))
  expect(dates().map(text)).toEqual(['刚刚', '刚刚', '刚刚'])
  const before = gallerySetup.mock.calls.length
  const originalGallery = findAll(mounted.root, node => node.props.class === 'test-gallery')[0]
  vi.advanceTimersByTime(30000)
  await nextTick()
  expect(dates().map(text)).toEqual(['1分钟前', '1分钟前', '1分钟前'])
  expect(dates().every(node => node.props['aria-label'] === '发布于2026-12-06 09:54（北京时间）')).toBe(true)
  post.value = { ...post.value, content: '编辑后', like_count: 1 }
  await nextTick()
  expect(dates().map(text)).toEqual(['1分钟前', '1分钟前', '1分钟前'])
  expect(post.value.display_published_at).toBe(published)
  expect(gallerySetup.mock.calls.length).toBe(before)
  expect(findAll(mounted.root, node => node.props.class === 'test-gallery')[0] === originalGallery).toBe(true)
  post.value = foldedPost(post.value)
  await nextTick()
  expect(dates().map(text)).toEqual(['1分钟前', '1分钟前'])
  mounted.unmount()
  expect(vi.getTimerCount()).toBe(0)
})
