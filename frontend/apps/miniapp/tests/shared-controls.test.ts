import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'

const search = component(new URL('../src/shared/SearchControls.vue', import.meta.url))
const tabs = component(new URL('../src/pages/user/features/shared/SelectionTabs.vue', import.meta.url))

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

it.each(['default', 'inline'])('blocks stale native events while disabled in %s search', appearance => {
  const updated = vi.fn(), submit = vi.fn(), clear = vi.fn()
  const mounted = mount(search, { appearance, modelValue: '保留关键词', placeholder: '搜索', disabled: true, showClear: true,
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

it.each(['default', 'inline'])('allows editing before submit is ready and forwards focus in %s search', appearance => {
  const updated = vi.fn(), submit = vi.fn(), focused = vi.fn(), blurred = vi.fn()
  const mounted = mount(search, { appearance, modelValue: '', placeholder: '搜索', submitDisabled: true, focus: true, maxlength: 100,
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

it.each(['default', 'underline'])('preserves controlled tab navigation with %s appearance', async appearance => {
  const select = vi.fn()
  const mounted = mount(tabs, { appearance, items: [{ id: 'post', label: '帖子' }, { id: 'comment', label: '评论' }],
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

it('places accessible inline submit and clear controls inside the field without applying input', async () => {
  const updated = vi.fn(), submit = vi.fn(), clear = vi.fn()
  const mounted = mount(search, { appearance: 'inline', modelValue: '', placeholder: '搜索昵称',
    'onUpdate:modelValue': updated, onSubmit: submit, onClear: clear })
  const field = findAll(mounted.root, node => node.props.class === 'search-field')[0]
  expect(findAll(field, node => node.type === 'button')).toHaveLength(1)
  expect(findAll(mounted.root, node => node.props.class === 'search-action')).toHaveLength(0)
  const input = findAll(field, node => node.type === 'input')[0]
  expect(input.props['confirm-type']).toBe('search')
  ;(input.props.onInput as (event: unknown) => void)({ detail: { value: '  林😀  ' } })
  expect(updated).toHaveBeenCalledWith('  林😀  ')
  expect(submit).not.toHaveBeenCalled()
  mounted.props.modelValue = '  林😀  '; mounted.props.showClear = true
  await nextTick()
  ;(input.props.onConfirm as () => void)()
  tap(findAll(field, node => node.props['aria-label'] === '搜索')[0])
  expect(submit).toHaveBeenCalledTimes(2)
  tap(findAll(field, node => node.props['aria-label'] === '清除搜索')[0])
  expect(clear).toHaveBeenCalledOnce()
  expect(input.props.value).toBe('  林😀  ')
  mounted.unmount()
})

it('keeps suffix navigation outside the search field and independent of disabled search', () => {
  const navigate = vi.fn(), submit = vi.fn()
  const wrapper = defineComponent({ setup: () => () => h(search, { appearance: 'inline', modelValue: '', placeholder: '搜索关注内容', disabled: true, onSubmit: submit }, {
    suffix: () => h('button', { 'aria-label': '关注的人', onTap: navigate }, '关注的人'),
  }) })
  const mounted = mount(wrapper)
  const field = findAll(mounted.root, node => node.props.class === 'search-field')[0]
  expect(findAll(field, node => node.props['aria-label'] === '关注的人')).toHaveLength(0)
  expect(findAll(mounted.root, node => node.type === 'button' && findAll(node, child => child !== node && child.type === 'button').length > 0)).toHaveLength(0)
  tap(findAll(mounted.root, node => node.props['aria-label'] === '关注的人')[0])
  expect(navigate).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
  mounted.unmount()
})

it('limits new visual rules to explicit variants with full-size touch targets', () => {
  const searchSource = readFileSync(new URL('../src/shared/SearchControls.vue', import.meta.url), 'utf8')
  const tabSource = readFileSync(new URL('../src/pages/user/features/shared/SelectionTabs.vue', import.meta.url), 'utf8')
  expect(searchSource).toContain("appearance: 'default'")
  expect(tabSource).toContain("appearance: 'default'")
  expect(searchSource).toMatch(/\.search-icon-action \{[^}]*min-height: 44px/)
  expect(searchSource).toContain("'search-icon-disabled': disabled || submitDisabled")
  expect(searchSource).not.toMatch(/(?:^|[,\s])button(?:[\s.#:\[]|$)/m)
  expect(searchSource).not.toMatch(/button\.search-icon-action\[disabled\]/)
  expect(tabSource).toMatch(/\.selection-tabs-underline \.selection-tab \{[^}]*min-height: 44px/)
  expect(tabSource).toMatch(/\.selection-tabs-underline \.selection-tab-active \{ background: transparent; color: var\(--primary\)/)
  expect(searchSource + tabSource).not.toMatch(/:deep|!important/)
})
