import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import * as invalidations from '../src/features/community/post-invalidations'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => vi.unstubAllGlobals())
function setup() {
  let clearScope!: () => void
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
    '../../shared/use-page': { confirm, navigate, usePage: (clear: () => void) => { clearScope = clear; return { busy, error, run: async (action: (current: () => boolean) => Promise<void>) => {
      if (busy.value) return
      error.value = ''
      busy.value = true
      try { await action(() => true) } catch (cause) { error.value = String(cause) } finally { busy.value = false }
    } } } },
    '../../shared/PageStatus.vue': { default: defineComponent({ props: ['busy', 'error'], setup: props => () => h('view', props.busy ? '正在加载…' : props.error) }) },
  })
  const mounted = mount(screen)
  const remove = () => tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '取消关注')[0])
  const input = () => findAll(mounted.root, target => target.type === 'input')[0]
  const edit = async (value: string) => {
    ;(input().props.onInput as (event: unknown) => void)({ detail: { value } })
    await nextTick()
  }
  const button = (label: string) => tap(findAll(mounted.root, target => target.type === 'button' && text(target) === label)[0])
  const submit = async () => {
    const calls = follows.mock.calls.length
    button('搜索')
    await vi.waitFor(() => expect(follows).toHaveBeenCalledTimes(calls + 1))
    await vi.waitFor(() => expect(input().props.disabled).toBe(false))
    await nextTick()
  }
  return { mounted, follows, follow, confirm, navigate, schoolContext, session, remove, edit, input, button, submit, clearScope: () => clearScope() }
}

it('manages people separately, confirms removal and invalidates the following feed', async () => {
  const { mounted, follows, follow, confirm, navigate, remove } = setup()
  await mounted.exposed.value.show()
  await nextTick()
  expect(follows).toHaveBeenCalledOnce()
  expect(text(mounted.root)).toContain('关注的人')
  tap(findAll(mounted.root, target => target.type === 'button' && text(target) === '查看关注内容')[0])
  expect(navigate).toHaveBeenCalledWith('/pages/tabs/following')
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

it('searches all followed people on the server, including people absent from the loaded list', async () => {
  const { mounted, follows, edit, submit, button, input } = setup()
  await mounted.exposed.value.show(); await nextTick()
  await edit('  远端 ABC%_.*😀  ')
  expect(follows).toHaveBeenCalledTimes(1)
  follows.mockResolvedValueOnce([{ id: 'remote', display_name: '远端 ABC%_.*😀' }])
  await submit()
  expect(follows).toHaveBeenLastCalledWith('school', '远端 ABC%_.*😀')
  expect(text(mounted.root)).toContain('远端 ABC%_.*😀')
  expect(findAll(mounted.root, target => target.type === 'text' && text(target) === '作者')).toHaveLength(0)
  button('清空')
  await vi.waitFor(() => expect(follows).toHaveBeenLastCalledWith('school', ''))
  await nextTick()
  expect(input().props.value).toBe('')
  expect(text(mounted.root)).toContain('作者')
  mounted.unmount()
})

it('submits keyboard searches and treats whitespace as an unfiltered server request', async () => {
  const { mounted, follows, edit, input } = setup()
  await mounted.exposed.value.show(); await nextTick()
  await edit(' \t ')
  ;(input().props.onConfirm as () => void)()
  await vi.waitFor(() => expect(follows).toHaveBeenCalledTimes(2))
  expect(follows).toHaveBeenLastCalledWith('school', '')
  mounted.unmount()
})

it('distinguishes loading, failure, no matches and an empty unfiltered list', async () => {
  const { mounted, follows, edit, submit } = setup()
  expect(text(mounted.root)).not.toContain('还没有关注的人')
  let finish!: (rows: unknown[]) => void
  follows.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const loading = mounted.exposed.value.show()
  await vi.waitFor(() => expect(text(mounted.root)).toContain('正在加载'))
  expect(text(mounted.root)).not.toContain('还没有关注的人')
  finish([])
  await loading; await nextTick()
  expect(text(mounted.root)).toContain('还没有关注的人')
  await edit('不存在')
  follows.mockRejectedValueOnce(new Error('网络异常'))
  await submit()
  expect(text(mounted.root)).toContain('网络异常')
  expect(text(mounted.root)).not.toContain('未找到匹配')
  follows.mockResolvedValueOnce([])
  await submit()
  expect(text(mounted.root)).toContain('未找到匹配的关注人')
  expect(text(mounted.root)).not.toContain('还没有关注的人')
  mounted.unmount()
})

it('keeps the submitted search on return and clears search and results on scope invalidation', async () => {
  const { mounted, follows, edit, submit, input, clearScope } = setup()
  await mounted.exposed.value.show(); await nextTick()
  await edit('作者'); await submit()
  mounted.exposed.value.hide()
  await mounted.exposed.value.show(); await nextTick()
  expect(follows).toHaveBeenLastCalledWith('school', '作者')
  clearScope(); await nextTick()
  expect(input().props.value).toBe('')
  expect(text(mounted.root)).not.toContain('取消关注')
  expect(text(mounted.root)).not.toContain('还没有关注的人')
  mounted.unmount()
})

it('removes only the selected duplicate name from search results and preserves the keyword', async () => {
  const { mounted, follows, edit, submit, remove, follow, input } = setup()
  await mounted.exposed.value.show(); await nextTick()
  await edit('同名')
  follows.mockResolvedValueOnce([{ id: 'one', display_name: '同名' }, { id: 'two', display_name: '同名' }])
  await submit()
  remove()
  await vi.waitFor(() => expect(follow).toHaveBeenCalledWith('school', 'one', false))
  await nextTick()
  expect(findAll(mounted.root, target => target.type === 'button' && text(target) === '取消关注')).toHaveLength(1)
  expect(input().props.value).toBe('同名')
  remove()
  await vi.waitFor(() => expect(follow).toHaveBeenCalledWith('school', 'two', false))
  await nextTick()
  expect(text(mounted.root)).toContain('未找到匹配的关注人')
  mounted.unmount()
})

it.each(['school', 'account'] as const)('discards a late search result after %s scope changes', async change => {
  const { mounted, follows, edit, button, input, schoolContext, session, clearScope } = setup()
  await mounted.exposed.value.show(); await nextTick()
  let finish!: (rows: unknown[]) => void
  follows.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  await edit('旧查询')
  button('搜索')
  await vi.waitFor(() => expect(follows).toHaveBeenCalledTimes(2))
  if (change === 'school') schoolContext.id = 'other'
  else session.user.id = 'other'
  clearScope()
  finish([{ id: 'stale', display_name: '旧查询作者' }])
  await vi.waitFor(() => expect(input().props.disabled).toBe(false))
  await nextTick()
  expect(input().props.value).toBe('')
  expect(text(mounted.root)).not.toContain('旧查询作者')
  expect(text(mounted.root)).not.toContain('还没有关注的人')
  mounted.unmount()
})
