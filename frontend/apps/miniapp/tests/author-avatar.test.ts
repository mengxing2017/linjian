import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useAvatarDisplay } from '../src/shared/use-avatar-display'
import { component, findAll, mount } from './support/vue-component'

const placeholder = '/static/images/avatar.png'
const image = component(new URL('../src/shared/AvatarImage.vue', import.meta.url))

function setup() {
  const pending: { resolve: (path: string) => void; reject: (cause: unknown) => void }[] = []
  const load = vi.fn(() => new Promise<string>((resolve, reject) => pending.push({ resolve, reject })))
  const release = vi.fn(), invalidate = vi.fn()
  let changeScope!: () => void
  const avatar = component(new URL('../src/features/community/AuthorAvatar.vue', import.meta.url), {
    '../../shared/AvatarImage.vue': { default: image },
    '../../shared/use-avatar-display': { useAvatarDisplay },
    '../school-context/context': { scopeKey: () => 'school', onScopeChange: (listener: () => void) => { changeScope = listener; return vi.fn() } },
    './author-avatar-files': { authorAvatarFile: load, releaseAuthorAvatars: release, invalidateAuthorAvatar: invalidate, retainAuthorAvatar: () => true },
  })
  const mounted = mount(avatar, { source: '/first', author: 'author', version: 'one' })
  const images = () => findAll(mounted.root, node => node.type === 'image')
  const visible = () => images().find(node => !String(node.props.class).includes('avatar-pending'))?.props.src
  const event = (path: string, type: 'onLoad' | 'onError') => (images().find(node => node.props.src === path)?.props[type] as () => void)()
  const update = async (source: string | null, version: string) => { mounted.props.source = source; mounted.props.version = version; await nextTick() }
  return { avatar, mounted, pending, load, release, invalidate, changeScope: () => changeScope(), visible, event, update, images }
}
async function settle() { await Promise.resolve(); await nextTick() }

it('keeps the old avatar until the new native image loads, including after a failed replacement', async () => {
  const env = setup()
  expect(env.visible()).toBe(placeholder)
  expect(findAll(env.mounted.root, node => node.props.class === 'avatar-frame')[0].props.style).toEqual({ width: '72rpx', height: '72rpx' })
  env.pending[0].resolve('/old.img'); await settle()
  env.event('/old.img', 'onLoad'); await settle()
  await env.update('/second', 'two')
  expect(env.visible()).toBe('/old.img')
  env.pending[1].resolve('/new.img'); await settle()
  expect(env.visible()).toBe('/old.img')
  env.event('/new.img', 'onError'); await settle()
  expect(env.visible()).toBe('/old.img')
  env.pending[2].resolve('/retry.img'); await settle()
  const rendered = env.images().find(node => node.props.src === '/retry.img')
  expect(rendered?.props.mode).toBe('aspectFill')
  env.event('/retry.img', 'onLoad'); await settle()
  expect(env.visible()).toBe('/retry.img')
  expect(env.images()).toEqual([rendered])
  await env.update(null, '')
  expect(env.visible()).toBe(placeholder)
  env.mounted.unmount()
})

it('retains the last rendered avatar when the same author is mounted with a new version', async () => {
  const env = setup()
  env.pending[0].resolve('/old.img'); await settle()
  env.event('/old.img', 'onLoad'); await settle()
  env.mounted.unmount()
  const next = mount(env.avatar, { source: '/second', author: 'author', version: 'two' })
  expect(findAll(next.root, node => node.type === 'image')[0].props.src).toBe('/old.img')
  expect(env.load).toHaveBeenCalledTimes(2)
  next.unmount()
})

it('discards stale downloads and clears a retained avatar when the scope changes or access is denied', async () => {
  const env = setup()
  await env.update('/second', 'two')
  env.pending[0].resolve('/stale.img'); await settle()
  expect(env.images()).toHaveLength(1)
  env.pending[1].resolve('/second.img'); await settle()
  env.event('/second.img', 'onLoad'); await settle()
  await env.update('/third', 'three')
  env.pending[2].reject({ status: 403 }); await settle()
  expect(env.visible()).toBe(placeholder)
  await env.update('/fourth', 'four')
  env.changeScope()
  env.pending[3].resolve('/fourth.img'); await settle()
  expect(env.images()).toHaveLength(1)
  env.mounted.unmount()
  expect(env.release).toHaveBeenCalled()
})
