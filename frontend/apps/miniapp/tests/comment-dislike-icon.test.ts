import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { isPersonallyHidden, type Comment } from '../src/features/community/api'
import * as contentDate from '../src/shared/content-date'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
const blank = defineComponent({ setup: () => () => h('view') })
const icon = defineComponent({ props: ['name', 'size'], setup: props => () => h('image', { name: props.name, size: props.size }) })
const commentItem = component(new URL('../src/pages/index/features/community/CommentItem.vue', import.meta.url), {
  './api': { isPersonallyHidden }, './user-home-navigation': { openUserHome: vi.fn() },
  '../../shared/content-date': contentDate, './AuthorAvatar.vue': { default: blank }, '../../shared/AppIcon.vue': { default: icon },
})
const item = { id: 'comment', author_id: 'author', author_name: '作者', audit_status: 'approved', visibility: 'visible', content: '评论正文', created_at: '2026-12-05T00:00:00Z' } as Comment

it.each([undefined, 'parent'])('renders an upright semantic dislike control for parent %s', async parent => {
  const dislike = vi.fn()
  const mounted = mount(commentItem, { item: { ...item, parent_id: parent }, userId: 'viewer', busy: false, canInteract: true, onDislike: dislike })
  const button = () => findAll(mounted.root, node => node.props['aria-label'] === '不喜欢此评论')[0]
  expect(findAll(button(), node => node.type === 'image' && node.props.name === 'dislike')[0].props.size).toBe(36)
  tap(button())
  expect(dislike).toHaveBeenCalledWith(expect.objectContaining({ id: 'comment' }))
  mounted.props.preferenceBusy = true
  await nextTick()
  expect(button().props.disabled).toBe(true)
  mounted.props.preferenceBusy = false
  mounted.props.busy = true
  await nextTick()
  expect(button().props.disabled).toBe(true)
  mounted.unmount()
})

it('preserves owner and audit visibility rules and never rotates the dislike icon', async () => {
  const mounted = mount(commentItem, { item, userId: 'author', busy: false, canInteract: true })
  expect(findAll(mounted.root, node => node.props['aria-label'] === '不喜欢此评论')).toHaveLength(0)
  mounted.props.userId = 'viewer'
  mounted.props.item = { ...item, audit_status: 'pending' }
  await nextTick()
  expect(findAll(mounted.root, node => node.props['aria-label'] === '不喜欢此评论')).toHaveLength(0)
  const source = readFileSync(new URL('../src/pages/index/features/community/CommentItem.vue', import.meta.url), 'utf8')
  expect(source).not.toMatch(/rotate\(\s*180deg\s*\)/)
  expect(source).toContain('min-height: 44px; min-width: 44px;')
  mounted.unmount()
})

it('shows only a context-local restore control, not the hidden authors identity or content', () => {
  const restore = vi.fn()
  const mounted = mount(commentItem, { item: { ...item, state: 'personally_hidden' }, userId: 'viewer', busy: false, canInteract: true, onRestore: restore })
  expect(text(mounted.root)).not.toContain('作者')
  expect(text(mounted.root)).not.toContain('评论正文')
  expect(findAll(mounted.root, node => node.props['aria-label'] === '不喜欢此评论')).toHaveLength(0)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '取消屏蔽')[0])
  expect(restore).toHaveBeenCalledExactlyOnceWith('comment')
  mounted.unmount()
})
