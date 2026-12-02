import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import * as invalidations from '../src/features/community/post-invalidations'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
function setup() {
  invalidations.clearPostInvalidations()
  const schoolContext = reactive({ id: 'school' })
  const session = reactive({ user: { id: 'user' } })
  const follows = vi.fn().mockResolvedValue([{ id: 'author', display_name: '作者' }])
  const follow = vi.fn().mockResolvedValue(undefined)
  const confirm = vi.fn().mockResolvedValue(true)
  const navigate = vi.fn()
  const busy = ref(false), error = ref('')
  const screen = component(new URL('../src/features/community/Following.vue', import.meta.url), {
    './api': { communityApi: { follows, follow } },
    '../school-context/context': { schoolContext, requireSchool: vi.fn().mockResolvedValue(true), scopeKey: () => schoolContext.id },
    '../identity/session': { session },
    './post-invalidations': invalidations,
    '../../shared/use-page': { confirm, navigate, usePage: () => ({ busy, error, run: async (action: (current: () => boolean) => Promise<void>) => {
      if (busy.value) return
      busy.value = true
      try { await action(() => true) } catch (cause) { error.value = String(cause) } finally { busy.value = false }
    } }) },
    '../../shared/PageStatus.vue': { default: defineComponent({ setup: () => () => h('view') }) },
  })
  const mounted = mount(screen)
  const remove = () => tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '取消关注')[0])
  return { mounted, follows, follow, confirm, navigate, schoolContext, session, remove }
}

it('manages people separately, confirms removal and invalidates the following feed', async () => {
  const { mounted, follows, follow, confirm, navigate, remove } = setup()
  await mounted.exposed.value.show()
  await nextTick()
  expect(follows).toHaveBeenCalledOnce()
  expect(text(mounted.root)).toContain('关注的人')
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '查看关注内容')[0])
  expect(navigate).toHaveBeenCalledWith('/pages/index/hot')
  remove()
  await vi.waitFor(() => expect(follow).toHaveBeenCalledWith('school', 'author', false))
  await nextTick()
  expect(confirm).toHaveBeenCalledWith('取消关注 作者？')
  expect(invalidations.followVersion('school:user', 'school')).toBeGreaterThan(0)
  expect(text(mounted.root)).not.toContain('取消关注')
  mounted.unmount()
})

it.each(['school', 'account', 'hide', 'cancel'] as const)('does not submit removal after %s changes during confirmation', async change => {
  const { mounted, follow, confirm, remove, schoolContext, session } = setup()
  await mounted.exposed.value.show(); await nextTick()
  let finish!: (value: boolean) => void
  confirm.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  remove()
  if (change === 'school') schoolContext.id = 'other'
  if (change === 'account') session.user.id = 'other'
  if (change === 'hide') mounted.exposed.value.hide()
  finish(change !== 'cancel')
  await nextTick(); await nextTick()
  expect(follow).not.toHaveBeenCalled()
  expect(invalidations.followVersion('school:user', 'school')).toBe(0)
  mounted.unmount()
})

it('retains the person and feed version when removal fails', async () => {
  const { mounted, follow, remove } = setup()
  await mounted.exposed.value.show(); await nextTick()
  follow.mockRejectedValueOnce(new Error('网络异常'))
  remove()
  await vi.waitFor(() => expect(follow).toHaveBeenCalledOnce())
  await nextTick()
  expect(text(mounted.root)).toContain('取消关注')
  expect(invalidations.followVersion('school:user', 'school')).toBe(0)
  mounted.unmount()
})

it('reloads after returning while a hidden load is still pending', async () => {
  const { mounted, follows } = setup()
  let finish!: (value: unknown[]) => void
  follows.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const first = mounted.exposed.value.show()
  await vi.waitFor(() => expect(follows).toHaveBeenCalledOnce())
  mounted.exposed.value.hide()
  const second = mounted.exposed.value.show()
  finish([{ id: 'stale', display_name: '旧作者' }])
  await Promise.all([first, second]); await nextTick()
  expect(follows).toHaveBeenCalledTimes(2)
  expect(text(mounted.root)).not.toContain('旧作者')
  expect(text(mounted.root)).toContain('作者')
  mounted.unmount()
})
