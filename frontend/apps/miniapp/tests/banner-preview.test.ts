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
