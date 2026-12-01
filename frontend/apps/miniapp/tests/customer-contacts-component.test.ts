import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { component, findAll, mount, tap, text } from './support/vue-component'
import * as contactState from '../src/features/operations/use-customer-contacts'

const cleanup: (() => void)[] = []
afterEach(() => { cleanup.splice(0).forEach(unmount => unmount()); vi.unstubAllGlobals() })

it('renders distinct modal identities even when two services download the same QR image', async () => {
  const display = vi.fn().mockResolvedValue({ customer: {
    enabled: true, note: '请备注来意', service: '/same', join: '/same', business: null,
    contact_sources: { service: 'dedicated', join: 'fallback', business: 'unavailable' },
  } })
  const imagePath = vi.fn().mockResolvedValue('/local-qr'), releaseImages = vi.fn(), invalidateImage = vi.fn()
  vi.stubGlobal('uni', { showToast: vi.fn(), previewImage: vi.fn() })
  const MenuItem = component(new URL('../src/shared/MenuItem.vue', import.meta.url), {
    './AppIcon.vue': { default: { template: '<view />' } },
  })
  const screen = component(new URL('../src/features/operations/CustomerContacts.vue', import.meta.url), {
    '../../shared/MenuItem.vue': { default: MenuItem },
    './api': { operationsApi: { display } },
    './use-customer-contacts': contactState,
    '../media/files': { imagePath, releaseImages, invalidateImage },
    '../school-context/context': { scopeKey: () => 'scope', onScopeChange: () => vi.fn() },
    '../../shared/use-page': { handlePageError: String, navigate: vi.fn() },
  })
  const mounted = mount(screen)
  cleanup.push(mounted.unmount)
  await mounted.exposed.value.show({ state: 'ready', school: 'school' })
  await nextTick()
  expect(imagePath).not.toHaveBeenCalled()
  const entry = (title: string) => findAll(mounted.root, node => node.type === 'button' && text(node).includes(title))[0]
  tap(entry('平台客服')); await nextTick(); await nextTick()
  expect(text(mounted.root)).toContain('平台客服专用联系方式')
  expect(findAll(mounted.root, node => node.type === 'scroll-view' && node.props.class === 'contact-dialog')).toHaveLength(1)
  expect(findAll(mounted.root, node => node.type === 'button' && text(node) === '查看大图')).toHaveLength(0)
  const image = findAll(mounted.root, node => node.type === 'image')[0]
  ;(image.props.onLoad as (event: unknown) => void)({ currentTarget: { dataset: { path: '/local-qr' } } })
  await nextTick()
  expect(findAll(mounted.root, node => node.type === 'button' && text(node) === '查看大图')).toHaveLength(1)
  ;(image.props.onError as (event: unknown) => void)({ currentTarget: { dataset: { path: '/local-qr' } } })
  await nextTick()
  expect(invalidateImage).toHaveBeenCalledWith('school', '/same')
  expect(text(mounted.root)).toContain('二维码显示失败')
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '重试二维码')[0])
  await nextTick(); await nextTick()
  expect(imagePath).toHaveBeenCalledTimes(2)
  tap(findAll(mounted.root, node => node.type === 'button' && text(node) === '关闭')[0]); await nextTick()
  expect(findAll(mounted.root, node => node.type === 'image')).toHaveLength(0)
  tap(entry('我要加盟')); await nextTick(); await nextTick()
  expect(text(mounted.root)).toContain('校园合作与加盟咨询')
  expect(text(mounted.root)).toContain('添加后请备注：我要加盟')
  expect(text(mounted.root)).not.toContain('平台客服专用联系方式')
  mounted.exposed.value.hide(); await nextTick()
  expect(releaseImages).toHaveBeenCalled()
  expect(findAll(mounted.root, node => node.type === 'image')).toHaveLength(0)
})
