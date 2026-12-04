import { expect, it } from 'vitest'
import { nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
it('shows the complete image, allows zoom and pan, and restores its initial scale', async () => {
  const preview = component(new URL('../src/features/operations/BannerPreview.vue', import.meta.url), { './ImagePreview.vue': { default: component(new URL('../src/features/operations/ImagePreview.vue', import.meta.url)) } })
  let closed = false
  const mounted = mount(preview, { source: '/private-local-image', title: '校园广告', onClose: () => { closed = true } })
  const image = findAll(mounted.root, node => node.type === 'image')[0]
  expect(image.props.mode).toBe('aspectFit')
  expect(image.props.src).toBe('/private-local-image')
  const area = () => findAll(mounted.root, node => node.type === 'movable-view')[0]
  expect(area().props.direction).toBe('none')
  ;(area().props.onScale as (event: unknown) => void)({ detail: { scale: 2 } })
  await nextTick()
  expect(area().props.direction).toBe('all')
  expect(area().props['scale-value']).toBe(2)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '还原')[0]); await nextTick()
  expect(area().props['scale-value']).toBe(1)
  expect(area().props.direction).toBe('none')
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '关闭')[0])
  expect(closed).toBe(true)
  mounted.unmount()
})

it('restores a zoomed image on tap and closes on the next tap, ignoring gestures', async () => {
  const preview = component(new URL('../src/features/operations/ImagePreview.vue', import.meta.url))
  let closed = 0
  const mounted = mount(preview, { source: '/first', title: '预览', onClose: () => { closed++ } })
  const area = () => findAll(mounted.root, node => node.type === 'movable-view')[0]
  const call = (name: string, event: unknown) => (area().props[name] as (event: unknown) => void)(event)
  const point = (x: number) => ({ touches: [{ clientX: x, clientY: 0 }] })
  call('onScale', { detail: { scale: 2 } }); await nextTick()
  call('onTouchstart', point(0)); call('onTouchmove', point(20)); tap(area()); await nextTick()
  expect(area().props['scale-value']).toBe(2)
  call('onTouchstart', point(0)); tap(area()); await nextTick()
  expect(area().props['scale-value']).toBe(1)
  expect(closed).toBe(0)
  call('onTouchstart', point(0)); tap(area())
  expect(closed).toBe(1)
  call('onScale', { detail: { scale: 2 } }); await nextTick()
  mounted.props.source = '/second'; await nextTick()
  expect(area().props['scale-value']).toBe(1)
  mounted.unmount()
})
