import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import * as composerLayout from '../src/pages/index/features/community/comment-composer-layout'
import { component, findAll, mount, tap, text } from './support/vue-component'

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

function setup(open = true) {
  vi.useFakeTimers()
  let keyboard!: (event: { height: number }) => void
  let resize!: () => void
  const window = { windowHeight: 724, windowWidth: 375, screenHeight: 812, safeArea: { bottom: 778 } }
  const uni = {
    getWindowInfo: vi.fn(() => window), hideKeyboard: vi.fn(),
    onKeyboardHeightChange: vi.fn((callback: typeof keyboard) => { keyboard = callback }), offKeyboardHeightChange: vi.fn(),
    onWindowResize: vi.fn((callback: typeof resize) => { resize = callback }), offWindowResize: vi.fn(),
  }
  vi.stubGlobal('uni', uni)
  const close = vi.fn()
  const submit = vi.fn()
  const screen = component(new URL('../src/pages/index/features/community/CommentComposer.vue', import.meta.url), { './comment-composer-layout': composerLayout })
  const view = mount(screen, { open, modelValue: '保留草稿', school: 'school', placeholder: '写评论', onClose: close, onSubmit: submit, 'onUpdate:modelValue': (value: string) => { view.props.modelValue = value } })
  const container = () => findAll(view.root, node => node.type === 'page-container')[0]
  const input = () => findAll(view.root, node => node.type === 'textarea')[0]
  const shell = () => findAll(view.root, node => node.props.class === 'comment-composer-layout')[0]
  async function enter() { await (container().props.onAfterenter as () => Promise<void>)(); await nextTick() }
  async function height(value: number) { keyboard({ height: value }); await vi.runAllTimersAsync(); await nextTick() }
  return { view, uni, close, submit, container, input, shell, enter, height, resize: () => resize(), window }
}

it('focuses only after the native panel enters and keeps one owner for keyboard displacement', async () => {
  const { view, input, shell, enter, height, window, resize, uni } = setup()
  expect(input().props.focus).toBe(false)
  await enter()
  expect(input().props.focus).toBe(true)
  const textarea = input()
  await height(300)
  expect(shell().props.style).toMatchObject({ paddingBottom: '300px' })
  expect(findAll(view.root, node => node.type === 'form')[0].props.style).toBeUndefined()
  expect(input().props['adjust-position']).toBe(false)
  expect(input().props.fixed).toBe(true)
  window.windowHeight = 424
  resize(); await vi.runAllTimersAsync(); await nextTick()
  expect(shell().props.style).toMatchObject({ paddingBottom: '0px' })
  expect(input()).toBe(textarea)
  expect(uni.onKeyboardHeightChange).toHaveBeenCalledOnce()
  view.unmount()
  expect(uni.offKeyboardHeightChange).toHaveBeenCalledOnce()
  expect(uni.offWindowResize).toHaveBeenCalledOnce()
})

it('retains the same textarea and draft across emoji switching, keyboard hiding, and panel reopening', async () => {
  const { view, input, shell, enter, height } = setup()
  await enter(); await height(300)
  const textarea = input()
  tap(findAll(view.root, node => node.props['aria-label'] === '选择表情')[0]); await nextTick()
  await height(300)
  expect(shell().props.style).toMatchObject({ paddingBottom: '0px' })
  tap(findAll(view.root, node => node.props['aria-label'] === '露齿笑')[0]); await nextTick()
  expect(input().props.value).toBe('保留草稿😀')
  tap(findAll(view.root, node => node.props['aria-label'] === '返回键盘')[0]); await nextTick(); await nextTick()
  await height(0)
  expect(input()).toBe(textarea)
  expect(view.props.open).toBe(true)
  view.props.open = false; await nextTick()
  await height(390)
  expect(shell().props.style).toMatchObject({ paddingBottom: '0px' })
  view.props.open = true; await nextTick(); await enter()
  expect(input().props.value).toBe('保留草稿😀')
  expect(input()).toBe(textarea)
  view.unmount()
})

it('requests close from overlay and native back without submitting or clearing the draft', async () => {
  const { view, close, submit, input, container, enter } = setup()
  await enter()
  ;(container().props.onClickoverlay as () => void)()
  ;(container().props.onBeforeleave as () => void)()
  await nextTick()
  expect(close).toHaveBeenCalledTimes(2)
  expect(submit).not.toHaveBeenCalled()
  expect(input().props.value).toBe('保留草稿')
  expect(input().props.focus).toBe(false)
  view.unmount()
})

it('does not autofocus after a close during entry and provides a small-viewport fallback', async () => {
  const { view, input, enter, container, window, height } = setup()
  const entering = enter()
  view.exposed.value.close()
  await entering
  expect(input().props.focus).toBe(false)
  window.windowHeight = 160
  await height(390)
  expect(text(view.root)).toContain('空间不足，请收起键盘继续编辑')
  expect(input().props.focus).toBe(false)
  expect(container().props.show).toBe(true)
  view.unmount()
})

it('keeps unconfirmed sends disabled after reopening without clearing the supplied draft', async () => {
  const { view, input } = setup(false)
  view.props.submitDisabled = true
  view.props.message = true
  view.props.unconfirmed = true
  view.props.open = true
  await nextTick()
  expect(findAll(view.root, node => node.props['form-type'] === 'submit')[0].props.disabled).toBe(true)
  expect(input().props.value).toBe('保留草稿')
  expect(text(view.root)).toContain('4/2000')
  view.unmount()
})

it('supports completing an empty report draft without sending a comment', async () => {
  const { view, submit, input, enter } = setup()
  view.props.title = '补充说明'
  view.props.limit = 482
  view.props.submitLabel = '完成'
  view.props.allowEmptySubmit = true
  view.props.modelValue = ''
  await nextTick(); await enter()
  expect(text(view.root)).toContain('补充说明')
  expect(text(view.root)).toContain('0/482')
  expect(findAll(view.root, node => node.props['form-type'] === 'submit')[0].props.disabled).toBe(false)
  const form = findAll(view.root, node => node.type === 'form')[0]
  ;(form.props.onSubmit as (event: unknown) => void)({ detail: { value: { content: '' } }, preventDefault() {} })
  expect(submit).toHaveBeenCalledWith('')
  expect(input().props.value).toBe('')
  view.unmount()
})

it('coalesces window changes, resets orientation coordinates and ignores resize after closing', async () => {
  const { view, window, resize, height, shell, uni } = setup()
  await height(300)
  window.windowWidth = 812
  window.windowHeight = 375
  resize(); resize(); await vi.runAllTimersAsync(); await nextTick()
  expect(shell().props.style).toMatchObject({ paddingBottom: '300px' })
  view.props.open = false; await nextTick()
  const reads = uni.getWindowInfo.mock.calls.length
  resize(); await height(300)
  expect(uni.getWindowInfo.mock.calls.length).toBe(reads)
  expect(shell().props.style).toMatchObject({ paddingBottom: '0px' })
  view.unmount()
})
