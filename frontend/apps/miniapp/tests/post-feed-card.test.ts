import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { defineComponent, h, nextTick, provide, ref } from 'vue'
import { contentClockKey } from '../src/shared/use-content-clock'
import type { CommunityPost } from '../src/features/community/api'
import { isPersonallyHidden } from '../src/features/community/api'
import { foldedPost } from '../src/features/community/api'
import * as contentDate from '../src/shared/content-date'
import * as copy from '../src/features/community/post-feed-card'
import * as sharing from '../src/features/community/sharing'
import * as authorNavigation from '../src/features/community/user-home-navigation'
import { component, findAll, mount, tap, text } from './support/vue-component'
beforeEach(() => vi.stubGlobal('uni', {}))
afterEach(() => vi.unstubAllGlobals())

const post: CommunityPost = {
  id: 'post',
  school_id: 'school',
  author_id: 'author',
  author_name: '作者',
  title: '帖子',
  display_label: '帖子',
  content: '正文',
  images: [], image_items: [], image_asset_ids: [],
  tags: [],
  audit_status: 'approved',
  visibility: 'visible',
  revision: 1,
  display_published_at: '2026-11-21T00:00:00Z',
  published_at_text: '2026-11-21 08:00',
  like_count: 2,
  comment_count: 1,
}
const preview = vi.fn()

it.each([
  ['../src/features/community/post-presentation/post-card/PostCard.vue', 'author-name-button'],
  ['../src/pages/index/features/community/Detail.vue', 'post-author-name'],
  ['../src/pages/index/features/community/CommentItem.vue', 'comment-name'],
])('left-aligns author names in %s instead of inheriting centered button content', (path, selector) => {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8')
  const rule = source.match(new RegExp(`\\.${selector}\\s*\\{([^}]+)\\}`))?.[1]
  expect(rule).toMatch(/justify-content:\s*flex-start|text-align:\s*left/)
})

it('normalizes real tags in server order and caps the visible set at two', () => {
  expect(copy.postFeedTags()).toEqual({ visible: [], remaining: 0 })
  expect(copy.postFeedTags([' ', ' 学习交流 ', '学习交流', '历史标签', '摄影', '日常'])).toEqual({ visible: ['学习交流', '历史标签'], remaining: 2 })
})

it('opts into informational tags without adding nested navigation or changing post actions', async () => {
  const open = vi.fn()
  const item = { ...post, tags: [' 超长标签'.repeat(15).trim(), '学习交流', '校园日常'] }
  const mounted = mount(card, { post: item, school: 'school', onOpen: open })
  const tags = () => findAll(mounted.root, node => node.props.class === 'feed-tags')
  expect(tags()).toHaveLength(0)
  mounted.props.showTags = true
  await nextTick()
  expect(tags()).toHaveLength(1)
  expect(text(tags()[0])).toContain('#学习交流+1')
  expect(findAll(tags()[0], node => node.type === 'button')).toHaveLength(0)
  expect(findAll(tags()[0], node => node.props['aria-label'] === item.tags[0])).toHaveLength(1)
  tap(tags()[0])
  expect(open).toHaveBeenCalledExactlyOnceWith(item)
  mounted.props.post = { ...item, tags: [] }
  await nextTick()
  expect(tags()).toHaveLength(0)
  mounted.unmount()
})
const icon = defineComponent({ props: ['name'], setup: props => () => h('text', { 'data-icon': props.name }) })
const image = defineComponent({
  props: ['school', 'source', 'variant'],
  setup: (props) => () =>
    h('image', {
      ...props,
      onTap: (event: { stopPropagation: () => void }) => {
        event.stopPropagation()
        preview()
      },
    }),
})
const actions = component(new URL('../src/features/community/post-presentation/post-actions/PostActions.vue', import.meta.url), {
  '../../sharing': sharing, '../../../../shared/AppIcon.vue': { default: icon },
})

it('keeps detail actions accessible and preserves interaction and native sharing', async () => {
  const like = vi.fn(), comment = vi.fn()
  const mounted = mount(actions, { mode: 'detail', likeCount: 12000, commentCount: 0, liked: true, canLike: true, canShare: true, onLike: like, onComment: comment })
  const buttons = () => findAll(mounted.root, node => node.type === 'button')
  expect(buttons().map(text)).toEqual(['1.2万', '0', '分享'])
  expect(buttons()[0].props['aria-pressed']).toBe(true)
  expect(buttons()[2].props['open-type']).toBe('share')
  tap(buttons()[0]); tap(buttons()[1])
  expect(like).toHaveBeenCalledOnce()
  expect(comment).toHaveBeenCalledOnce()
  mounted.props.canShare = false
  mounted.props.canLike = false
  await nextTick()
  expect(buttons()[0].props.disabled).toBe(true)
  expect(buttons()[2].props).toMatchObject({ disabled: '', 'aria-label': '暂不可分享' })
  expect(buttons()[1].props.disabled).toBeUndefined()
  mounted.unmount()
})
const card = component(new URL('../src/features/community/post-presentation/post-card/PostCard.vue', import.meta.url), {
  '../../user-home-navigation': authorNavigation,
  '../../api': { isPersonallyHidden },
  '../../AuthorAvatar.vue': { default: defineComponent({ props: ['source', 'author', 'version'], setup: props => () => h('view', { class: 'test-avatar', ...props }) }) },
  '../../post-feed-card': copy,
  '../../../../shared/content-date': contentDate,
  '../post-actions/PostActions.vue': { default: actions },
  '../../../../shared/AppIcon.vue': { default: icon },
  '../../../media/PostGallery.vue': { default: component(new URL('../src/features/media/PostGallery.vue', import.meta.url), {
    './PrivateImage.vue': { default: image },
    './files': { imagePath: vi.fn(), releaseImages: vi.fn(), retainImage: vi.fn(), invalidateImage: vi.fn() },
    '../school-context/context': { scopeKey: () => 'scope', onScopeChange: () => () => {} },
    '@dcloudio/uni-app': { onShow: vi.fn(), onHide: vi.fn() },
  }) },
})

it('does not render disliked posts or restore prompts in aggregate cards', async () => {
  const open = vi.fn(), restore = vi.fn(), author = vi.fn()
  const folded = foldedPost(post)
  const mounted = mount(card, { post: folded, school: 'school', onOpen: open, onRestore: restore, onOpenAuthor: author })
  expect(text(mounted.root)).not.toContain('作者')
  expect(text(mounted.root)).not.toContain('该帖子已被你屏蔽')
  expect(text(mounted.root)).not.toContain('正文')
  expect(findAll(mounted.root, node => node.props.role === 'link')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.props.class === 'feed-counts')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.type === 'button')).toHaveLength(0)
  expect(restore).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  mounted.unmount()
})

it('reformats a retained card across the calendar year without replacing its post or gallery', async () => {
  const now = ref(new Date('2026-12-31T23:59:00+08:00').getTime())
  const retained = { ...post, images: ['portrait'] }
  const mounted = mount(defineComponent({ setup() {
    provide(contentClockKey, now)
    return () => h(card, { post: retained, school: 'school' })
  } }))
  await nextTick()
  const galleryImage = findAll(mounted.root, node => node.type === 'image')[0]
  expect(text(mounted.root)).toContain('11-21 08:00')
  expect(text(mounted.root)).not.toContain('2026-11-21')
  now.value = new Date('2027-01-01T00:00:00+08:00').getTime()
  await nextTick()
  expect(text(mounted.root)).toContain('2026-11-21 08:00')
  expect(findAll(mounted.root, node => node.type === 'image')[0]).toBe(galleryImage)
  expect(findAll(mounted.root, node => node.props.class === 'feed-time')[0].props['aria-label']).toBe('发布于2026-11-21 08:00（北京时间）')
  mounted.unmount()
})

it.each([
  ['', '只有正文', { title: '', summary: '只有正文' }],
  ['只有标题', '', { title: '', summary: '只有标题' }],
  [' 同一标题 ', '同一\n标题', { title: '', summary: '同一\n标题' }],
  ['不同标题', '有独立正文', { title: '不同标题', summary: '有独立正文' }],
  ['', '', { title: '', summary: '' }],
])('deduplicates presentation without modifying source content: %s', (title, content, expected) => {
  const input = { title, content }
  expect(copy.postFeedCopy(input)).toEqual(expected)
  expect(input).toEqual({ title, content })
})

it('renders a single card, uses the whole card for navigation and all images for grouped preview', async () => {
  const open = vi.fn()
  const mounted = mount(card, { post, school: 'school', onOpen: open })
  expect(findAll(mounted.root, (target) => target.type === 'image')).toHaveLength(0)
  expect(text(mounted.root)).toContain('作者')
  expect(text(mounted.root)).not.toContain('查看全文')
  expect(text(mounted.root)).not.toContain('发布时间：')
  const link = findAll(mounted.root, (target) => target.props.role === 'link')[0]
  tap(link)
  expect(open).toHaveBeenCalledWith(post)
  mounted.props.post = { ...post, images: ['portrait', 'second'] }
  await nextTick()
  const images = findAll(mounted.root, (target) => target.type === 'image')
  expect(images).toHaveLength(2)
  expect(images[0].props).toMatchObject({ school: 'school', source: 'portrait', variant: 'feed' })
  tap(images[0])
  expect(preview).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledOnce()
  mounted.unmount()
})

it('keeps moderation and visibility information only on personal posts and reacts to refreshed props', async () => {
  const mounted = mount(card, { post: { ...post, title: '正文' }, school: 'school', mine: true, userId: 'author' })
  expect(findAll(mounted.root, (target) => target.props.class === 'feed-title')).toHaveLength(0)
  expect(text(mounted.root)).not.toContain('已通过审核')
  expect(findAll(mounted.root, target => target.props.class === 'feed-status')).toHaveLength(0)
  for (const [audit_status, label] of [
    ['pending', '待审核'],
    ['rejected', '未通过审核'],
  ] as const) {
    mounted.props.post = { ...post, audit_status, visibility: 'hidden' }
    await nextTick()
    expect(text(mounted.root)).toContain(`状态：隐藏 · ${label}`)
  }
  mounted.props.post = {
    ...post,
    author_name: '',
    content: 'long'.repeat(1000),
    visibility: 'offline',
  }
  await nextTick()
  expect(text(mounted.root)).toContain('校园成员')
  expect(text(mounted.root)).toContain('系统下架')
  expect(text(mounted.root)).toContain(`${'long'.repeat(60)}…`)
  expect(text(mounted.root)).not.toContain('long'.repeat(1000))
  expect(text(mounted.root)).not.toContain('已通过审核')
  mounted.props.userId = 'another-user'
  await nextTick()
  expect(text(mounted.root)).not.toContain('状态：')
  mounted.props.mine = false
  await nextTick()
  expect(text(mounted.root)).not.toContain('状态：')
  mounted.unmount()
})

it('keeps list actions separate from card navigation and carries the native share target', async () => {
  const open = vi.fn(), like = vi.fn(), comment = vi.fn()
  const item = { ...post, liked: false, can_interact: true, can_share: true }
  const mounted = mount(card, { post: item, school: 'school', onOpen: open, onLike: like, onComment: comment })
  const buttons = findAll(mounted.root, target => target.type === 'button' && String(target.props.class).includes('count-button'))
  tap(buttons[0]); tap(buttons[1]); tap(buttons[2])
  expect(like).toHaveBeenCalledExactlyOnceWith(item)
  expect(comment).toHaveBeenCalledExactlyOnceWith(item)
  expect(open).not.toHaveBeenCalled()
  expect(buttons[2].props).toMatchObject({ 'open-type': 'share', 'data-post-id': 'post', 'data-school': 'school' })
  expect(findAll(buttons[2], node => node.props['data-icon'] === 'share')).toHaveLength(1)
  mounted.props.post = { ...item, liked: true, like_count: 12000, can_share: false }
  await nextTick()
  expect(text(mounted.root)).toContain('已赞 1.2万')
  expect(findAll(mounted.root, target => target.props['open-type'] === 'share')).toHaveLength(0)
  mounted.unmount()
})

it('opens more actions for an interactive post including the author own post without navigating', () => {
  const open = vi.fn(), more = vi.fn()
  const item = { ...post, liked: false, can_interact: true, can_share: true }
  const mounted = mount(card, { post: item, school: 'school', userId: 'author', mine: true, onOpen: open, onMore: more })
  tap(findAll(mounted.root, node => node.props['aria-label'] === '更多操作')[0])
  expect(more).toHaveBeenCalledExactlyOnceWith(item)
  expect(open).not.toHaveBeenCalled()
  mounted.unmount()
})

it('keeps zero counts out of the action labels and shows the first like', async () => {
  const mounted = mount(actions, { likeCount: 0, commentCount: 0, canLike: true })
  const labels = () => findAll(mounted.root, node => node.type === 'button').map(text)
  expect(labels()).toEqual(['赞', '评论', '暂不可分享'])
  mounted.props.likeCount = 1
  mounted.props.liked = true
  await nextTick()
  expect(labels()).toEqual(['已赞 1', '评论', '暂不可分享'])
  mounted.props.likeCount = 0
  mounted.props.liked = false
  mounted.props.commentCount = 3
  await nextTick()
  expect(labels()).toEqual(['赞', '评论 3', '暂不可分享'])
  mounted.unmount()
})

it('shows the pin marker for an untitled pinned post and removes it after unpinning', async () => {
  const mounted = mount(card, { post: { ...post, title: '', is_top: true }, school: 'school' })
  expect(findAll(mounted.root, node => node.props['aria-label'] === '学校置顶')).toHaveLength(1)
  expect(text(mounted.root)).toContain('置顶')
  mounted.props.post = { ...post, is_top: false }
  await nextTick()
  expect(findAll(mounted.root, node => node.props['aria-label'] === '学校置顶')).toHaveLength(0)
  mounted.unmount()
})

it('binds the current author avatar and version without giving the post body an avatar column', async () => {
  const mounted = mount(card, { post: { ...post, author_avatar_url: '/avatar-one', author_avatar_version: 'one' }, school: 'school' })
  const avatar = () => findAll(mounted.root, node => node.props.class === 'test-avatar')[0]
  expect(avatar().props).toMatchObject({ source: '/avatar-one', author: 'author', version: 'one' })
  expect(avatar().parent?.parent?.props.class).toBe('feed-meta')
  mounted.props.post = { ...post, author_avatar_url: '/avatar-two', author_avatar_version: 'two' }
  await nextTick()
  expect(avatar().props).toMatchObject({ source: '/avatar-two', version: 'two' })
  mounted.unmount()
})

it('opens the author from avatar or nickname without opening the enclosing post', () => {
  const open = vi.fn(), openAuthor = vi.fn()
  const mounted = mount(card, { post, school: 'school', onOpen: open, onOpenAuthor: openAuthor })
  const avatar = findAll(mounted.root, node => node.type === 'button' && node.props['aria-label'] === '进入作者的个人主页')[0]
  tap(avatar)
  expect(openAuthor).toHaveBeenCalledWith('author')
  expect(open).not.toHaveBeenCalled()
  mounted.unmount()
})

it('opens a cancelled author placeholder without an author ID or a post-detail tap', async () => {
  const open = vi.fn(), openAuthor = vi.fn()
  const cancelled = { ...post, account_state: 'cancelled', author_id: null, author_name: '账号已注销' }
  const mounted = mount(card, { post: cancelled, onOpen: open, onOpenAuthor: openAuthor })
  const avatar = () => findAll(mounted.root, node => node.type === 'button' && node.props['aria-label'] === '进入账号已注销的个人主页')[0]
  expect(avatar().props.disabled).toBe(false)
  tap(avatar())
  expect(openAuthor).toHaveBeenCalledWith(null, 'cancelled')
  expect(open).not.toHaveBeenCalled()
  mounted.props.post = { ...cancelled, account_state: undefined }
  await nextTick()
  expect(avatar().props.disabled).toBe(true)
  mounted.unmount()
})
