import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { isPersonallyHidden, type Comment } from '../src/features/community/api'
import * as contentDate from '../src/shared/content-date'
import { canOpenAuthorHome } from '../src/features/community/user-home-navigation'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
const blank = defineComponent({ setup: () => () => h('view') })
const icon = defineComponent({ props: ['name', 'size', 'selected'], setup: props => () => h('image', { name: props.name, size: props.size, selected: props.selected }) })
const openUserHome = vi.fn()
const commentItem = component(new URL('../src/pages/index/features/community/CommentItem.vue', import.meta.url), {
  './api': { isPersonallyHidden }, './user-home-navigation': { openUserHome, canOpenAuthorHome },
  '../../shared/content-date': contentDate, './AuthorAvatar.vue': { default: blank }, '../../shared/AppIcon.vue': { default: icon },
})
const item = { id: 'comment', author_id: 'author', author_name: '作者', audit_status: 'approved', visibility: 'visible', content: '评论正文', created_at: '2026-12-05T00:00:00Z' } as Comment

const more = (root: Parameters<typeof findAll>[0]) => findAll(root, node => node.props['aria-label'] === '更多评论操作')[0]
const likes = (root: Parameters<typeof findAll>[0]) => findAll(root, node => node.type === 'button' && typeof node.props['aria-pressed'] === 'boolean')

it('lets a redacted comment author open the anonymous homepage without enabling reply', () => {
  const mounted = mount(commentItem, { item: { ...item, author_id: null, author_name: '账号已注销', account_state: 'cancelled' }, busy: false, canInteract: true })
  const author = findAll(mounted.root, node => node.props['aria-label'] === '进入账号已注销的个人主页')[0]
  expect(author.props.disabled).toBe(false)
  tap(author)
  expect(openUserHome).toHaveBeenCalledWith(null, 'cancelled')
  expect(likes(mounted.root)).toHaveLength(0)
  mounted.unmount()
})

it.each([undefined, 'parent'])('puts disinterest in the menu for parent %s', async parent => {
  const showActionSheet = vi.fn().mockResolvedValue({ tapIndex: 1 })
  vi.stubGlobal('uni', { showActionSheet })
  const dislike = vi.fn()
  const mounted = mount(commentItem, { item: { ...item, parent_id: parent }, userId: 'viewer', busy: false, canInteract: true, onDislike: dislike })
  expect(findAll(mounted.root, node => node.type === 'image' && node.props.name === 'dislike')).toHaveLength(0)
  tap(more(mounted.root))
  await nextTick()
  expect(showActionSheet).toHaveBeenLastCalledWith({ itemList: ['查看对话', '不感兴趣（仅对你屏蔽此条）', '举报'] })
  expect(dislike).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'comment' }))
  mounted.props.preferenceBusy = true
  await nextTick()
  tap(more(mounted.root))
  await nextTick()
  expect(showActionSheet).toHaveBeenLastCalledWith({ itemList: ['查看对话', '举报'] })
  expect(dislike).toHaveBeenCalledTimes(1)
  mounted.unmount()
})

it.each([undefined, 'parent'])('reports the selected comment for parent %s', async parent => {
  vi.stubGlobal('uni', { showActionSheet: vi.fn().mockResolvedValue({ tapIndex: 2 }) })
  const report = vi.fn()
  const mounted = mount(commentItem, { item: { ...item, parent_id: parent }, userId: 'viewer', busy: false, canInteract: false, onReport: report })
  tap(more(mounted.root))
  await nextTick()
  expect(report).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'comment', parent_id: parent }))
  mounted.unmount()
})

it('keeps the owner delete action and omits disinterest for pending comments', async () => {
  const showActionSheet = vi.fn().mockResolvedValue({ tapIndex: 1 })
  vi.stubGlobal('uni', { showActionSheet })
  const remove = vi.fn()
  const mounted = mount(commentItem, { item, userId: 'author', busy: false, canInteract: false, canDelete: true, onRemove: remove })
  tap(more(mounted.root))
  await nextTick()
  expect(showActionSheet).toHaveBeenLastCalledWith({ itemList: ['查看对话', '删除评论'] })
  expect(remove).toHaveBeenCalledExactlyOnceWith(item)
  mounted.props.userId = 'viewer'
  mounted.props.item = { ...item, audit_status: 'pending' }
  await nextTick()
  tap(more(mounted.root))
  expect(showActionSheet).toHaveBeenLastCalledWith({ itemList: ['查看对话'] })
  expect(likes(mounted.root)).toHaveLength(0)
  mounted.unmount()
})

it('distinguishes unknown, zero, selected and disabled comment likes', async () => {
  const like = vi.fn()
  const mounted = mount(commentItem, { item, userId: 'viewer', busy: false, canInteract: true, onLike: like })
  const button = () => likes(mounted.root)[0]
  expect(text(button())).toBe('')
  expect(button().props).toMatchObject({ disabled: false, 'aria-pressed': false, 'aria-label': '点赞评论' })
  expect(findAll(button(), node => node.type === 'image' && node.props.name === 'like')[0].props.size).toBe(36)
  tap(button())
  expect(like).toHaveBeenCalledExactlyOnceWith(item)
  like.mockClear()
  mounted.props.item = { ...item, author_id: null, like_count: 0, liked: false, can_like: true }
  await nextTick()
  expect(text(button())).toBe('0')
  expect(button().props.disabled).toBe(false)
  tap(button())
  expect(like).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ like_count: 0 }))
  mounted.props.item = { ...item, parent_id: 'parent', like_count: 12, liked: true, can_like: false }
  await nextTick()
  expect(text(button())).toBe('12')
  expect(button().props).toMatchObject({ disabled: true, 'aria-pressed': true })
  expect(findAll(button(), node => node.type === 'image' && node.props.name === 'like')[0].props.selected).toBe(true)
  mounted.unmount()
})

it('shows a restore control on the hidden comment', () => {
  const restore = vi.fn()
  const mounted = mount(commentItem, { item: { ...item, state: 'personally_hidden' }, userId: 'viewer', busy: false, canInteract: true, onRestore: restore })
  expect(text(mounted.root)).not.toContain('作者')
  expect(text(mounted.root)).not.toContain('评论正文')
  expect(more(mounted.root)).toBeUndefined()
  expect(likes(mounted.root)).toHaveLength(0)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '取消屏蔽')[0])
  expect(restore).toHaveBeenCalledExactlyOnceWith('comment')
  mounted.unmount()
})
