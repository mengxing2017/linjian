import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

const search = component(new URL('../src/shared/SearchControls.vue', import.meta.url))
const tabs = component(new URL('../src/shared/SelectionTabs.vue', import.meta.url))

it('keeps the full keyword and delegates searches and clearing to the page', async () => {
  const updated = vi.fn(), submit = vi.fn(), clear = vi.fn()
  const mounted = mount(search, { modelValue: '', placeholder: '搜索关注的人', showClear: true,
    'onUpdate:modelValue': updated, onSubmit: submit, onClear: clear })
  const input = () => findAll(mounted.root, node => node.type === 'input')[0]
  const keyword = '  姓名 ABC%_.*😀 中文长昵称  '
  ;(input().props.onInput as (event: unknown) => void)({ detail: { value: keyword } })
  expect(updated).toHaveBeenCalledExactlyOnceWith(keyword)
  mounted.props.modelValue = keyword
  await nextTick()
  expect(input().props.value).toBe(keyword)
  expect(input().props.maxlength).toBe(-1)
  ;(input().props.onConfirm as () => void)()
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '搜索')[0])
  expect(submit).toHaveBeenCalledTimes(2)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '清空')[0])
  expect(clear).toHaveBeenCalledOnce()
  expect(input().props.value).toBe(keyword)
  mounted.unmount()
})

it('blocks stale native events while disabled without clearing the page keyword', () => {
  const updated = vi.fn(), submit = vi.fn(), clear = vi.fn()
  const mounted = mount(search, { modelValue: '保留关键词', placeholder: '搜索', disabled: true, showClear: true,
    'onUpdate:modelValue': updated, onSubmit: submit, onClear: clear })
  const input = findAll(mounted.root, node => node.type === 'input')[0]
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '迟到的输入' } })
  ;(input.props.onConfirm as () => void)()
  for (const button of findAll(mounted.root, node => node.type === 'button')) tap(button)
  expect(updated).not.toHaveBeenCalled()
  expect(submit).not.toHaveBeenCalled()
  expect(clear).not.toHaveBeenCalled()
  expect(input.props.value).toBe('保留关键词')
  mounted.unmount()
})

it('allows editing before submit is ready and forwards native focus changes', () => {
  const updated = vi.fn(), submit = vi.fn(), focused = vi.fn(), blurred = vi.fn()
  const mounted = mount(search, { modelValue: '', placeholder: '搜索', submitDisabled: true, focus: true, maxlength: 100,
    'onUpdate:modelValue': updated, onSubmit: submit, onFocus: focused, onBlur: blurred })
  const input = findAll(mounted.root, node => node.type === 'input')[0]
  expect(input.props.disabled).toBeUndefined()
  expect(input.props.focus).toBe(true)
  expect(input.props.maxlength).toBe(100)
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '姓名' } })
  ;(input.props.onConfirm as () => void)()
  const event = { detail: { value: '姓名' } }
  ;(input.props.onFocus as (event: unknown) => void)(event)
  ;(input.props.onBlur as (event: unknown) => void)(event)
  expect(updated).toHaveBeenCalledWith('姓名')
  expect(submit).not.toHaveBeenCalled()
  expect(focused).toHaveBeenCalledWith(event)
  expect(blurred).toHaveBeenCalledWith(event)
  mounted.unmount()
})

it('uses the same controlled tab navigation for messages and content preferences', async () => {
  const select = vi.fn()
  const mounted = mount(tabs, { items: [{ id: 'post', label: '帖子' }, { id: 'comment', label: '评论' }],
    modelValue: 'post', label: '不喜欢的内容分类', idPrefix: 'preference-tab', onSelect: select })
  const button = (id: string) => findAll(mounted.root, node => node.props.id === `preference-tab-${id}`)[0]
  expect(findAll(mounted.root, node => node.props.role === 'tablist')).toHaveLength(1)
  expect(button('post').props['aria-selected']).toBe(true)
  tap(button('comment'))
  expect(select).toHaveBeenCalledWith('comment')
  expect(button('post').props['aria-selected']).toBe(true)
  mounted.props.modelValue = 'comment'
  await nextTick()
  expect(button('comment').props['aria-selected']).toBe(true)
  expect(button('post').props['aria-selected']).toBe(false)
  expect(findAll(mounted.root, node => node.type === 'scroll-view')[0].props['scroll-into-view']).toBe('preference-tab-comment')
  mounted.unmount()
})
