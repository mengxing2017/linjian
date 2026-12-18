import { defineComponent, h, nextTick, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { component, findAll, mount, text } from './support/vue-component'
it.each([false, true])('loads campus tags with empty=%s', async empty => {
  const load = vi.fn().mockResolvedValue({ tags: empty ? [] : [{ id: 'tag', name: '学习交流' }] })
  const status = defineComponent({ props: ['empty'], setup: props => () => h('view', { 'data-empty': props.empty }) })
  const screen = component(new URL('../src/pages/user/features/community/Tags.vue', import.meta.url), {
    '../../../../features/community/home-menu-display': { cachedHomeMenu: () => undefined, readHomeMenu: load },
    '../school-context/context': { requireSchool: async () => true, schoolContext: { id: 'school' }, scopeKey: () => 'scope' },
    '../../shared/use-page': { usePage: () => ({ busy: ref(false), error: ref(''), run: async (action: (current: () => boolean) => Promise<void>) => action(() => true) }) },
    '../../shared/PageStatus.vue': { default: status },
  })
  const mounted = mount(screen)
  await mounted.exposed.value.show()
  await nextTick()
  expect(findAll(mounted.root, target => target.props.class === 'heading')).toHaveLength(0)
  expect(load).toHaveBeenCalledWith('school')
  if (!empty) expect(text(mounted.root)).toContain('学习交流')
  expect(findAll(mounted.root, target => target.props['data-empty'] === empty)).toHaveLength(1)
  mounted.unmount()
})
