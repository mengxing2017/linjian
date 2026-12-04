import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import * as dates from '../src/shared/content-date'
import * as preferences from '../src/features/community/content-preferences'
import { clearPostInvalidations } from '../src/features/community/post-invalidations'

afterEach(() => { vi.unstubAllGlobals(); clearPostInvalidations() })
function setup() {
  const api = {
    contentPreferences: vi.fn().mockResolvedValue({ items: [{ id: 'preference', school_id: 'school', target_type: 'post', target_id: 'post', disliked: true, created_at: '2026-12-04T00:00:00Z' }], page: { has_more: false } }),
    setContentPreference: vi.fn().mockResolvedValue(undefined),
    contentPreference: vi.fn(),
  }
  let scope = 'scope'
  const blank = defineComponent({ props: ['error'], setup: props => () => h('text', props.error ?? '') })
  vi.stubGlobal('uni', { showToast: vi.fn() })
  const screen = component(new URL('../src/features/community/ContentPreferences.vue', import.meta.url), {
    './api': { communityApi: api },
    '../identity/session': { session: { user: { id: 'user' } } },
    '../school-context/context': { requireSchool: async () => true, schoolContext: { id: 'school' }, scopeKey: () => scope, onScopeChange: () => vi.fn() },
    '../../shared/use-page': { handlePageError: String },
    '../../shared/content-date': dates,
    '../../shared/PageStatus.vue': { default: blank },
    './content-preferences': preferences,
  })
  const mounted = mount(screen)
  return { mounted, api, change: () => { scope = 'other' } }
}
it('keeps a permanent restore entry without returning the original content and supports tabs', async () => {
  const { mounted, api } = setup()
  await mounted.exposed.value.show(); await nextTick()
  expect(api.contentPreferences).toHaveBeenCalledWith('school', 'post', 1)
  expect(text(mounted.root)).toContain('已屏蔽的帖子')
  api.contentPreferences.mockResolvedValue({ items: [], page: { has_more: false } })
  const restore = findAll(mounted.root, node => node.type === 'button' && text(node) === '取消不喜欢')[0]
  tap(restore)
  await vi.waitFor(() => expect(api.setContentPreference).toHaveBeenCalledExactlyOnceWith('school', 'post', 'post', false))
  await vi.waitFor(() => expect(text(mounted.root)).not.toContain('已屏蔽的帖子'))
  const comments = findAll(mounted.root, node => node.type === 'button' && text(node) === '评论')[0]
  tap(comments)
  await vi.waitFor(() => expect(api.contentPreferences).toHaveBeenLastCalledWith('school', 'comment', 1))
  mounted.unmount()
})
it('ignores the previous account list after the scope changes or the page hides', async () => {
  const { mounted, api, change } = setup()
  let resolve!: (value: { items: unknown[]; page: { has_more: boolean } }) => void
  api.contentPreferences.mockReturnValueOnce(new Promise(done => { resolve = done }))
  const showing = mounted.exposed.value.show()
  await vi.waitFor(() => expect(api.contentPreferences).toHaveBeenCalledOnce())
  change(); mounted.exposed.value.hide()
  resolve({ items: [{ id: 'old', target_type: 'post', target_id: 'old' }], page: { has_more: false } })
  await showing; await nextTick()
  expect(text(mounted.root)).not.toContain('已屏蔽的帖子')
  mounted.unmount()
})
