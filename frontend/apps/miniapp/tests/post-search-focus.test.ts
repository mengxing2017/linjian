import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import * as postSearch from '../src/pages/index/features/community/use-post-search'
import { component, findAll, mount } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())

function setup() {
  let ensure!: (allowed: boolean) => void
  const pendingSchool = new Promise<boolean>(resolve => { ensure = resolve })
  vi.stubGlobal('uni', {})
  const blank = defineComponent({ setup: () => () => h('view') })
  const phone = defineComponent({ setup: (_, { expose }) => { expose({ close: vi.fn() }); return () => h('view') } })
  const screen = component(new URL('../src/pages/index/features/community/Search.vue', import.meta.url), {
    './user-home-navigation': { openUserHome: vi.fn() },
    '../../shared/PageWindow.vue': { default: blank },
    '../../shared/AppIcon.vue': { default: blank },
    '../../../../features/community/post-presentation/post-card/PostCard.vue': { default: blank },
    '../miniapp-users/PhoneBindingPanel.vue': { default: phone },
    './api': { communityApi: {} },
    './use-post-search': postSearch,
    '../school-context/context': {
      requireSchool: () => pendingSchool,
      schoolContext: { id: 'school' }, scopeKey: () => 'scope', onScopeChange: () => vi.fn(),
    },
    '../identity/session': { session: { user: { id: 'user' } } },
    '../../shared/use-page': { handlePageError: String, navigate: vi.fn() },
    './use-post-list-actions': {
      createPostListActions: () => ({ pending: ref([]), unconfirmed: ref([]), errors: ref({}), lastDisliked: ref(), preferenceError: ref(''), reset: vi.fn(), loaded: vi.fn() }),
    },
  })
  const mounted = mount(screen)
  const input = () => findAll(mounted.root, node => node.type === 'input')[0]
  return { mounted, input, ensure }
}

it('allows typing during school preparation and requests focus after the native view update', async () => {
  const { mounted, input, ensure } = setup()
  const showing = mounted.exposed.value.show()
  await nextTick()
  expect(input().props.disabled).toBeUndefined()
  expect(input().props.focus).toBe(false)
  await nextTick()
  await nextTick()
  expect(input().props.focus).toBe(true)
  ;(input().props.onBlur as () => void)()
  await nextTick()
  expect(input().props.focus).toBe(false)
  ;(input().props.onFocus as () => void)()
  await nextTick()
  expect(input().props.focus).toBe(true)
  ensure(true)
  await showing
  mounted.unmount()
})

it('cancels pending focus when hidden and focuses again when the empty search page returns', async () => {
  const { mounted, input, ensure } = setup()
  const showing = mounted.exposed.value.show()
  await nextTick()
  mounted.exposed.value.hide()
  await nextTick()
  await nextTick()
  expect(input().props.focus).toBe(false)
  ensure(true)
  await showing
  const returning = mounted.exposed.value.show()
  await nextTick()
  await returning
  await nextTick()
  expect(input().props.focus).toBe(true)
  mounted.unmount()
})
