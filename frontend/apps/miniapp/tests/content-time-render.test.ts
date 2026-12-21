import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { isPersonallyHidden, foldedPost, type CommunityPost, type Comment } from '../src/features/community/api'
import * as contentDate from '../src/shared/content-date'
import * as feedCopy from '../src/features/community/post-feed-card'
import * as authorNavigation from '../src/features/community/user-home-navigation'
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
  './user-home-navigation': { ...authorNavigation, openUserHome: vi.fn() },
  '../../shared/content-date': contentDate,
  './AuthorAvatar.vue': { default: blank },
  '../../shared/AppIcon.vue': { default: blank },
}
const card = component(new URL('../src/features/community/post-presentation/post-card/PostCard.vue', import.meta.url), {
  ...dependencies, '../post-feed-card': feedCopy, './PostActions.vue': { default: blank }, '../../media/PostGallery.vue': { default: gallery },
})
const comment = component(new URL('../src/pages/index/features/community/CommentItem.vue', import.meta.url), {
  ...dependencies,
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

it('keeps dual badges beside the nickname and preserves the timestamp when the badges change', async () => {
  const published = '2026-12-06T09:54:30+08:00'
  const post = ref({ id: 'post', author_id: 'author', author_name: '在图书馆复习到闭馆的同学 LongName 📚', content: '正文', images: [], tags: [], display_published_at: published, verification_badges: ['merchant', 'student', 'merchant'] } as unknown as CommunityPost)
  const mounted = mount(defineComponent({ setup: () => () => h(card, { post: post.value }) }))
  const row = findAll(mounted.root, node => node.props.class === 'feed-author-row')[0]
  const date = findAll(mounted.root, node => node.props.class === 'feed-time')[0]
  expect(row?.parent).toBe(date?.parent)
  expect(text(row)).toBe(post.value.author_name)
  expect(findAll(row, node => node.type === 'image').map(node => node.props['aria-label'])).toEqual(['学生认证', '商户认证'])
  post.value = { ...post.value, verification_badges: [] }
  await nextTick()
  expect(findAll(row, node => node.type === 'image')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.props.class === 'feed-time')[0]).toBe(date)
  mounted.unmount()
})

it('keeps comment badges beside the author and suppresses them for cancelled authors', async () => {
  const item = ref({ id: 'reply', parent_id: 'comment', author_id: 'author', author_name: '作者', content: '回复', created_at: '2026-12-06T09:54:30+08:00', audit_status: 'approved', visibility: 'visible', verification_badges: ['merchant'], reply_context: { state: 'available', author_name: '很长的被回复昵称', excerpt: '原评论', id: 'comment' } } as Comment)
  const mounted = mount(defineComponent({ setup: () => () => h(comment, { item: item.value, busy: false, canInteract: true }) }))
  const author = findAll(mounted.root, node => node.props.class === 'comment-author')[0]
  const target = findAll(mounted.root, node => String(node.props.class).startsWith('reply-target'))[0]
  expect(findAll(author, node => node.type === 'image').map(node => node.props['aria-label'])).toEqual(['商户认证'])
  expect(target.parent).toBe(author.parent?.parent)
  item.value = { ...item.value, account_state: 'cancelled' }
  await nextTick()
  expect(findAll(author, node => node.type === 'image')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.props.class === 'comment-date')).toHaveLength(1)
  mounted.unmount()
})
