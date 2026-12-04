import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { component, findAll, mount } from './support/vue-component'

const image = component(new URL('../src/shared/AvatarImage.vue', import.meta.url))
afterEach(() => vi.clearAllMocks())

it('keeps a fixed circular image, crops centrally and falls back after decode errors', async () => {
  const mounted = mount(image, { source: '/loaded.img', size: 72 })
  const rendered = () => findAll(mounted.root, node => node.type === 'image')[0]
  expect(rendered().props).toMatchObject({ src: '/loaded.img', mode: 'aspectFill', 'aria-hidden': 'true', style: { width: '72rpx', height: '72rpx', borderRadius: '50%', flexShrink: 0 } })
  ;(rendered().props.onError as () => void)()
  await nextTick()
  expect(rendered().props.src).toBe('/static/images/avatar.png')
  mounted.props.source = '/new.img'
  await nextTick()
  expect(rendered().props.src).toBe('/new.img')
  mounted.unmount()
})

it('discards late avatar results after changing source, scope or unmounting', async () => {
  const pending: ((file: string) => void)[] = []
  const load = vi.fn(() => new Promise<string>(resolve => pending.push(resolve)))
  const release = vi.fn()
  let changeScope!: () => void
  let refresh!: () => void
  const avatar = component(new URL('../src/features/community/AuthorAvatar.vue', import.meta.url), {
    '../../shared/AvatarImage.vue': { default: image },
    '../school-context/context': { onScopeChange: (listener: () => void) => { changeScope = listener; return vi.fn() } },
    './author-avatar-files': { authorAvatarFile: load, releaseAuthorAvatars: release, invalidateAuthorAvatar: vi.fn(), onAuthorAvatarsCleared: (listener: () => void) => { refresh = listener; return vi.fn() } },
  })
  const mounted = mount(avatar, { source: '/first', author: 'author', version: 'one' })
  mounted.props.source = '/second'
  mounted.props.version = 'two'
  await nextTick()
  pending[0]('/stale.img')
  await Promise.resolve(); await nextTick()
  const rendered = () => findAll(mounted.root, node => node.type === 'image')[0]
  expect(rendered().props.src).toBe('/static/images/avatar.png')
  pending[1]('/second.img')
  await Promise.resolve(); await nextTick()
  expect(rendered().props.src).toBe('/second.img')
  refresh()
  await nextTick()
  expect(rendered().props.src).toBe('/static/images/avatar.png')
  pending[2]('/refreshed.img')
  await Promise.resolve(); await nextTick()
  expect(rendered().props.src).toBe('/refreshed.img')
  changeScope()
  await nextTick()
  expect(rendered().props.src).toBe('/static/images/avatar.png')
  mounted.props.source = '/third'
  await nextTick()
  mounted.unmount()
  pending[3]('/unmounted.img')
  await Promise.resolve()
  expect(release).toHaveBeenCalled()
})
