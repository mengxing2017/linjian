import { expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import * as data from '@linjian/emoji-data'
import { component, mount, findAll, tap, text } from './support/vue-component'

it('keeps the post canvas expanding with one native submit and an emoji control', async () => {
  let keyboard!: (event: { height: number }) => void
  vi.stubGlobal('uni', { onKeyboardHeightChange: (callback: typeof keyboard) => { keyboard = callback }, offKeyboardHeightChange: vi.fn() })
  const submit = vi.fn()
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '旧正文', school: 'school', limit: 20000, mode: 'post', postCanvas: true, submitLabel: '保存', onSubmit: submit })
  const textarea = findAll(view.root, node => node.type === 'textarea')[0]
  expect(textarea.props['auto-height']).toBe(true)
  expect(textarea.props['adjust-position']).toBe(true)
  expect(findAll(view.root, node => node.props['aria-label'] === '选择表情')).toHaveLength(1)
  expect(findAll(view.root, node => node.props['form-type'] === 'submit')).toHaveLength(1)
  keyboard({ height: 300 }); await nextTick()
  const controls = findAll(view.root, node => String(node.props.class).includes('composer-controls-fixed'))[0]
  expect(controls.props.style).toMatchObject({ bottom: '300px', paddingBottom: '0px' })
  expect(textarea.props.style).toMatchObject({ maxHeight: undefined })
  const form = findAll(view.root, node => node.type === 'form')[0]
  ;(form.props.onSubmit as (event: unknown) => void)({ detail: { value: { content: '最后输入的正文' } } })
  expect(submit).toHaveBeenCalledExactlyOnceWith('最后输入的正文')
  view.props.submitting = true; await nextTick()
  expect(text(view.root)).toContain('保存中')
  keyboard({ height: 0 }); await nextTick()
  expect(controls.props.style).toMatchObject({ bottom: '0px', paddingBottom: 'env(safe-area-inset-bottom)' })
  view.unmount(); vi.unstubAllGlobals()
})

it('focuses the post canvas repeatedly and returns from the emoji panel to the saved cursor', async () => {
  vi.stubGlobal('uni', { hideKeyboard: vi.fn() })
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '前后', school: 'school', limit: 20000, mode: 'post', postCanvas: true })
  const textarea = findAll(view.root, node => node.type === 'textarea')[0]
  const blank = findAll(view.root, node => node.props.class === 'composer-canvas-space')[0]

  tap(blank); await nextTick()
  expect(textarea.props.focus).toBe(true)
  tap(blank); await nextTick()
  expect(textarea.props.focus).toBe(false)
  await nextTick()
  expect(textarea.props.focus).toBe(true)

  ;(textarea.props.onBlur as (event: unknown) => void)({ detail: { cursor: 1 } })
  tap(findAll(view.root, node => node.props['aria-label'] === '选择表情')[0]); await nextTick()
  expect(findAll(view.root, node => node.props['aria-label'] === '返回键盘')).toHaveLength(1)
  tap(blank); await nextTick(); await nextTick()
  expect(findAll(view.root, node => node.type === 'scroll-view')).toHaveLength(0)
  expect(textarea.props.focus).toBe(true)
  expect(textarea.props.cursor).toBe(1)

  view.props.disabled = true; await nextTick()
  tap(blank); await nextTick()
  expect(textarea.props.focus).toBe(false)
  expect(findAll(view.root, node => node.props['aria-label'] === '选择表情')[0].props.disabled).toBe(true)

  view.unmount(); vi.unstubAllGlobals()
})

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

it('keeps the same textarea and emoji panel for continuous insertion and sends without preview', async () => {
  vi.stubGlobal('uni', { hideKeyboard: vi.fn() })
  const submit = vi.fn()
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '正文', school: 'school', limit: 2000, mode: 'comment', onSubmit: submit, 'onUpdate:modelValue': (value: string) => { view.props.modelValue = value } })
  const textarea = findAll(view.root, node => node.type === 'textarea')[0]
  tap(findAll(view.root, node => node.props['aria-label'] === '选择表情')[0]); await nextTick()
  tap(findAll(view.root, node => node.props['aria-label'] === '露齿笑')[0])
  tap(findAll(view.root, node => node.props['aria-label'] === '爱心')[0]); await nextTick()
  expect(view.props.modelValue).toBe('正文😀❤️')
  expect(findAll(view.root, node => node.type === 'textarea')[0]).toBe(textarea)
  expect(textarea.props.focus).toBe(false)
  expect(findAll(view.root, node => node.props['aria-label'] === '返回键盘')).toHaveLength(1)
  expect(text(view.root)).not.toContain('预览')
  tap(findAll(view.root, node => node.type === 'button' && text(node) === '发送')[0])
  expect(submit).toHaveBeenCalledExactlyOnceWith('正文😀❤️')
  expect(textarea.props['hold-keyboard']).toBe(true)
  expect(textarea.props['show-confirm-bar']).toBe(false)
  expect(textarea.props.fixed).toBe(true)
  view.unmount(); vi.unstubAllGlobals()
})

it.each(['', '滞后的旧值'])('sends the latest input on the first tap with the keyboard open and ignores a native snapshot of %j', async nativeValue => {
  vi.stubGlobal('uni', { hideKeyboard: vi.fn() })
  const submit = vi.fn()
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '', school: 'school', limit: 2000, mode: 'comment', focus: true, onSubmit: submit })
  const textarea = findAll(view.root, node => node.type === 'textarea')[0]
  const input = textarea.props.onInput as (event: unknown) => void
  input({ detail: { value: '最新\n正' } })
  input({ detail: { value: '最新\n正文' } })
  await nextTick()
  const form = findAll(view.root, node => node.type === 'form')[0]
  ;(form.props.onSubmit as (event: unknown) => void)({ detail: { value: { content: nativeValue } } })
  expect(submit).not.toHaveBeenCalled()
  expect(textarea.props.focus).toBe(true)
  const send = findAll(view.root, node => node.type === 'button' && text(node) === '发送')[0]
  tap(send)
  tap(send)
  expect(submit).toHaveBeenCalledExactlyOnceWith('最新\n正文')
  expect(textarea.props.value).toBe('最新\n正文')
  expect(textarea.props.onConfirm).toBeUndefined()
  expect(send.props['form-type']).toBeUndefined()
  view.unmount(); vi.unstubAllGlobals()
})

it.each(['', '   ', '字'.repeat(2001)])('rejects an invalid edited draft without rewriting it', async value => {
  vi.stubGlobal('uni', {})
  const submit = vi.fn()
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '旧值', school: 'school', limit: 2000, mode: 'comment', onSubmit: submit })
  const textarea = findAll(view.root, node => node.type === 'textarea')[0]
  ;(textarea.props.onInput as (event: unknown) => void)({ detail: { value } })
  await nextTick()
  const send = findAll(view.root, node => node.type === 'button' && text(node) === '发送')[0]
  expect(send.props.disabled).toBe(true)
  tap(send)
  expect(submit).not.toHaveBeenCalled()
  expect(findAll(view.root, node => node.type === 'textarea')[0].props.value).toBe(value)
  view.unmount(); vi.unstubAllGlobals()
})

it('uses one keyboard offset and ignores late height and selection callbacks while inactive', async () => {
  let keyboard!: (event: { height: number }) => void
  let selection!: (range: { start: number; end: number }) => void
  const off = vi.fn()
  vi.stubGlobal('uni', {
    hideKeyboard: vi.fn(), onKeyboardHeightChange: (callback: typeof keyboard) => { keyboard = callback }, offKeyboardHeightChange: off,
    getSelectedTextRange: (options: { success: typeof selection }) => { selection = options.success },
  })
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '前后', school: 'school', limit: 2000, mode: 'comment', active: true, 'onUpdate:modelValue': (value: string) => { view.props.modelValue = value } })
  const form = findAll(view.root, node => node.type === 'form')[0]
  keyboard({ height: 300 }); await nextTick()
  expect(form.props.style).toMatchObject({ paddingBottom: '300px' })
  tap(findAll(view.root, node => node.props['aria-label'] === '选择表情')[0]); await nextTick()
  keyboard({ height: 300 }); await nextTick()
  expect(form.props.style).toMatchObject({ paddingBottom: 'env(safe-area-inset-bottom)' })
  view.props.active = false; await nextTick()
  keyboard({ height: 280 }); selection({ start: 0, end: 2 }); await nextTick()
  expect(form.props.style).toMatchObject({ paddingBottom: 'env(safe-area-inset-bottom)' })
  expect(findAll(view.root, node => node.props['aria-label'] === '露齿笑')).toHaveLength(0)
  view.props.active = true; await nextTick()
  tap(findAll(view.root, node => node.props['aria-label'] === '选择表情')[0]); await nextTick()
  tap(findAll(view.root, node => node.props['aria-label'] === '露齿笑')[0]); await nextTick()
  expect(view.props.modelValue).toBe('前后😀')
  tap(findAll(view.root, node => node.props['aria-label'] === '返回键盘')[0]); await nextTick(); await nextTick()
  expect(findAll(view.root, node => node.type === 'textarea')[0].props.focus).toBe(true)
  view.unmount()
  expect(off).toHaveBeenCalledExactlyOnceWith(keyboard)
  vi.unstubAllGlobals()
})

it('grows comment input from two to five lines without growing the toolbar', async () => {
  vi.stubGlobal('uni', {})
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '', school: 'school', limit: 2000, mode: 'comment' })
  const textarea = findAll(view.root, node => node.type === 'textarea')[0]
  const change = textarea.props.onLinechange as (event: unknown) => void
  expect(textarea.props.style).toMatchObject({ height: '4.7em' })
  change({ detail: { lineCount: 12 } }); await nextTick()
  expect(textarea.props.style).toMatchObject({ height: '9.5em' })
  change({ detail: { lineCount: 1 } }); await nextTick()
  expect(textarea.props.style).toMatchObject({ height: '4.7em' })
  expect(findAll(view.root, node => node.type === 'button' && text(node) === '发送')).toHaveLength(1)
  view.unmount(); vi.unstubAllGlobals()
})

it('sends the latest input with the external comment composer and the keyboard open', async () => {
  let keyboard!: (event: { height: number }) => void
  vi.stubGlobal('uni', { onKeyboardHeightChange: (callback: typeof keyboard) => { keyboard = callback }, offKeyboardHeightChange: vi.fn() })
  const submit = vi.fn()
  const screen = component(new URL('../src/shared/emoji/EmojiEditor.vue', import.meta.url))
  const view = mount(screen, { modelValue: '正文', school: 'school', limit: 2000, mode: 'comment', layout: 'external', inputMaxHeight: 100, onSubmit: submit })
  const form = findAll(view.root, node => node.type === 'form')[0]
  const textarea = findAll(view.root, node => node.type === 'textarea')[0]
  keyboard({ height: 390 }); await nextTick()
  expect(form.props.style).toBeUndefined()
  expect(textarea.props.style).toEqual({ height: '80px' })
  expect(text(view.root)).toContain('2/2000')
  ;(textarea.props.onLinechange as (event: unknown) => void)({ detail: { lineCount: 10 } }); await nextTick()
  expect(textarea.props.style).toEqual({ height: '100px' })
  ;(textarea.props.onInput as (event: unknown) => void)({ detail: { value: '输入法最后的文字' } })
  tap(findAll(view.root, node => node.type === 'button' && text(node) === '发送')[0])
  expect(submit).toHaveBeenCalledExactlyOnceWith('输入法最后的文字')
  view.unmount(); vi.unstubAllGlobals()
})
