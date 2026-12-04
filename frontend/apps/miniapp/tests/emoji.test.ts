import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import * as data from '@linjian/emoji-data'
import { component, mount, findAll, tap, text } from './support/vue-component'

it('uses platform assets and replaces a failed image with its shortcode', async () => {
  const screen = component(new URL('../src/shared/emoji/EmojiText.vue', import.meta.url))
  const view = mount(screen, { text: '😀' })
  const image = findAll(view.root, node => node.type === 'image')[0]
  expect(image.props.src).toMatch(/^https:\/\/api.example.test\/api\/v1\/emoji\//)
  ;(image.props.onError as () => void)()
  await nextTick()
  expect(findAll(view.root, node => node.type === 'image')).toHaveLength(0)
  expect(text(view.root)).toBe(':grinning:')
  view.unmount()
})

it('inserts a platform emoji at the native cursor without rewriting input-method text', async () => {
  vi.stubGlobal('uni', { hideKeyboard: vi.fn() })
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '前后', school: 'school', limit: 2000, 'onUpdate:modelValue': (value: string) => { view.props.modelValue = value } })
  const input = () => findAll(view.root, node => node.type === 'textarea')[0]
  expect(input().props.maxlength).toBe(-1)
  ;(input().props.onBlur as (event: unknown) => void)({ detail: { cursor: 1 } })
  tap(findAll(view.root, node => node.props['aria-label'] === '选择表情')[0]); await nextTick()
  tap(findAll(view.root, node => node.props['aria-label'] === '露齿笑')[0]); await nextTick(); await nextTick()
  expect(view.props.modelValue).toBe('前😀后')
  expect(input().props.cursor).toBe(3)
  const paste = '👩‍💻'.repeat(1000)
  ;(input().props.onInput as (event: unknown) => void)({ detail: { value: paste, cursor: paste.length } })
  await nextTick()
  expect(view.props.modelValue).toBe(paste)
  expect(text(view.root)).toContain('请删减后提交')
  view.unmount(); vi.unstubAllGlobals()
})

it('keeps small catalog data and grapheme boundaries without OS emoji rendering', () => {
  expect(data.platformEmoji).toHaveLength(40)
  expect(data.textExcerpt('前👩‍💻后', 2)).toBe('前…')
  expect(data.localSegments('👩‍💻')).toEqual([{ type: 'text', text: ':emoji_u1F469_200D_1F4BB:' }])
})

it('replaces the native highlighted range and ignores the subsequent blur cursor', async () => {
  vi.stubGlobal('uni', { hideKeyboard: vi.fn(), getSelectedTextRange: (options: { success: (range: { start: number; end: number }) => void }) => options.success({ start: 1, end: 3 }) })
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '前😀后', school: 'school', limit: 2000, 'onUpdate:modelValue': (value: string) => { view.props.modelValue = value } })
  const button = findAll(view.root, node => node.props['aria-label'] === '选择表情')[0]
  ;(button.props.onTouchstart as () => void)()
  ;(findAll(view.root, node => node.type === 'textarea')[0].props.onBlur as (event: unknown) => void)({ detail: { cursor: 3 } })
  tap(button); await nextTick()
  tap(findAll(view.root, node => node.props['aria-label'] === '爱心')[0]); await nextTick(); await nextTick()
  expect(view.props.modelValue).toBe('前❤️后')
  view.unmount(); vi.unstubAllGlobals()
})
