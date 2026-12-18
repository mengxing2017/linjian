import { afterEach, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import { formatRegion } from '@linjian/china-regions'
import type { SchoolDisplay } from '../src/features/school-context/api'
import { component, findAll, mount, tap, text } from './support/vue-component'

const scope = vi.hoisted(() => ({ listeners: new Set<() => void>(), invalidate: vi.fn() }))
vi.mock('../src/features/school-context/context', () => ({
  onScopeChange: (listener: () => void) => {
    scope.listeners.add(listener)
    return () => scope.listeners.delete(listener)
  },
  invalidateSchool: scope.invalidate,
  scopeKey: () => 'account:school',
}))
vi.mock('../src/app/navigation', () => ({ openPage: vi.fn() }))
vi.mock('../src/features/school-context/api', () => ({ schoolsApi: { branding: vi.fn() } }))

import { usePage } from '../src/shared/use-page'
import { defaultTheme, themeColor } from '../src/features/school-context/branding'
import * as imageDisplay from '../src/shared/use-avatar-display'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
  scope.listeners.clear()
  vi.clearAllMocks()
})

async function settle() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}

function setup(overrides: Partial<SchoolDisplay> = {}) {
  const school: SchoolDisplay = {
    id: 'bound-school', name: '海棠大学', short_name: '海大', province: '浙江省', city: '杭州市', area: '西湖区',
    latitude: 30, longitude: 120, status: 'normal', revision: 3,
    logo_url: null, header_bg_image_url: null, theme_primary: '#285F65', theme_secondary: '#8AB6AA', theme_text_color: '#FFFFFF',
    ...overrides,
  }
  const context = reactive({ school: undefined as SchoolDisplay | undefined })
  const requireSchool = vi.fn(async () => { context.school = school; return true })
  const brandingFile = vi.fn(async (schoolId: string, purpose: string, revision: number) => `/linjian-test/${schoolId}-${purpose}-${revision}.img`)
  const releaseBranding = vi.fn()
  const onScopeChange = (listener: () => void) => {
    scope.listeners.add(listener)
    return () => scope.listeners.delete(listener)
  }
  const brand = component(new URL('../src/features/school-context/BrandImage.vue', import.meta.url), {
    './branding': { brandingFile, releaseBranding, retainBranding: () => false, invalidateBranding: vi.fn() }, './context': { onScopeChange, scopeKey: () => context.school?.id ?? '' },
    '../../shared/use-avatar-display': imageDisplay,
  })
  const screen = component(new URL('../src/pages/plugin/features/school-context/SchoolInfo.vue', import.meta.url), {
    './context': { schoolContext: context, requireSchool },
    '../../shared/use-page': { usePage },
    './BrandImage.vue': { default: brand },
    './branding': { defaultTheme, themeColor },
    '@linjian/china-regions': { formatRegion },
  })
  const mounted = mount(screen)
  cleanups.push(mounted.unmount)
  function clearScope() {
    context.school = undefined
    scope.listeners.forEach(listener => listener())
  }
  scope.invalidate.mockImplementation(clearScope)
  return { mounted, school, context, requireSchool, brandingFile, releaseBranding, clearScope }
}

it.each(['海棠大学', '海大'])('shows the full school identity only once when its short name is %s', async shortName => {
  const { mounted, requireSchool } = setup({ short_name: shortName })
  await mounted.exposed.value.show()
  await settle()
  expect(requireSchool).toHaveBeenCalledExactlyOnceWith(undefined, false)
  expect(findAll(mounted.root, target => target.props.class === 'school-info-card')).toHaveLength(1)
  expect(text(mounted.root).match(/海棠大学/g)).toHaveLength(1)
  expect(text(mounted.root).match(/浙江省 \/ 杭州市 \/ 西湖区/g)).toHaveLength(1)
  expect(findAll(mounted.root, target => target.props.class === 'school-info-name').map(text)).toEqual(['海棠大学'])
  expect(findAll(mounted.root, target => target.props.role === 'heading')[0].props['aria-level']).toBe('2')
  for (const copy of ['我的学校', '海大', '一个账号', '仅绑定', '不能直接切换', '换校须提交申请', '审核通过后更新绑定', '已绑定', '已认证', '地区未填写', '申请更换学校']) {
    expect(text(mounted.root)).not.toContain(copy)
  }
  expect(findAll(mounted.root, target => ['button', 'input', 'navigator'].includes(target.type))).toHaveLength(0)
})

it('retains the complete trimmed school name and deduplicates municipality region names', async () => {
  const name = '海棠大学国际工程与人文艺术联合学院'
  const { mounted } = setup({ name: `  ${name}  `, province: '北京市', city: '北京市', area: '海淀区' })
  await mounted.exposed.value.show()
  expect(findAll(mounted.root, target => target.props.class === 'school-info-name').map(text)).toEqual([name])
  expect(findAll(mounted.root, target => target.props.class === 'school-info-region').map(text)).toEqual(['北京市 / 海淀区'])
})

it('omits absent regions without treating the school as empty', async () => {
  const { mounted } = setup({ province: '', city: '', area: '' })
  await mounted.exposed.value.show()
  expect(findAll(mounted.root, target => target.props.class === 'school-info-region')).toHaveLength(0)
  expect(text(mounted.root)).toContain('海棠大学')
  expect(text(mounted.root)).not.toContain('未填写')
})

it('uses a short color band and the existing logo placeholder without downloading absent assets', async () => {
  const { mounted, brandingFile } = setup()
  await mounted.exposed.value.show()
  await settle()
  expect(brandingFile).not.toHaveBeenCalled()
  expect(findAll(mounted.root, target => String(target.props.class).includes('school-info-cover--plain'))).toHaveLength(1)
  expect(findAll(mounted.root, target => String(target.props.class).split(' ').includes('school-brand-logo')).map(text)).toEqual(['校'])
  expect(findAll(mounted.root, target => target.type === 'image')).toHaveLength(0)
  expect(findAll(mounted.root, target => target.props.class === 'school-info-logo')[0].props['aria-hidden']).toBe('true')
})

it('loads configured branding through BrandImage using the school and revision, never the supplied URLs', async () => {
  const { mounted, brandingFile } = setup({ logo_url: 'https://example.invalid/logo', header_bg_image_url: 'https://example.invalid/header' })
  await mounted.exposed.value.show()
  await settle()
  expect(brandingFile).toHaveBeenCalledTimes(2)
  expect(brandingFile).toHaveBeenCalledWith('bound-school', 'logo', 3, expect.any(Object))
  expect(brandingFile).toHaveBeenCalledWith('bound-school', 'header', 3, expect.any(Object))
  const cover = findAll(mounted.root, target => target.props.class === 'school-info-cover')[0]
  expect(cover.props['aria-hidden']).toBe('true')
  expect(findAll(cover, target => target.type === 'image')[0].props.src).toBe('/linjian-test/bound-school-header-3.img')
  expect(findAll(mounted.root, target => target.type === 'image').map(target => target.props.src)).toEqual([
    '/linjian-test/bound-school-header-3.img', '/linjian-test/bound-school-logo-3.img',
  ])
})

it('keeps readable school information and a placeholder when branding downloads fail', async () => {
  const { mounted, brandingFile } = setup({ logo_url: '/logo', header_bg_image_url: '/header' })
  brandingFile.mockRejectedValue(new Error('asset unavailable'))
  await mounted.exposed.value.show()
  await settle()
  expect(text(mounted.root)).toContain('海棠大学')
  expect(text(mounted.root)).toContain('浙江省 / 杭州市 / 西湖区')
  expect(text(mounted.root)).toContain('校')
  expect(text(mounted.root)).not.toContain('asset unavailable')
  expect(findAll(mounted.root, target => target.props.role === 'alert')).toHaveLength(0)
})

it('validates cover theme colors without applying the theme text color to white content', async () => {
  const { mounted } = setup({ theme_primary: 'url(https://example.invalid)', theme_secondary: '#FFFFFF', theme_text_color: '#FFFFFF' })
  await mounted.exposed.value.show()
  const cover = findAll(mounted.root, target => String(target.props.class).includes('school-info-cover'))[0]
  expect(cover.props.style).toEqual({ background: 'linear-gradient(135deg,#6A5AF9,#FFFFFF)' })
  const name = findAll(mounted.root, target => target.props.class === 'school-info-name')[0]
  expect(name.props.style).toBeUndefined()
})

it('shows a single initial loading state without an empty school card', async () => {
  const { mounted, requireSchool } = setup()
  let finish!: () => void
  requireSchool.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = () => resolve(false) }))
  const showing = mounted.exposed.value.show()
  await settle()
  expect(text(mounted.root)).toBe('正在加载学校资料…')
  expect(findAll(mounted.root, target => target.props.role === 'status')).toHaveLength(1)
  expect(findAll(mounted.root, target => target.props.class === 'school-info-card')).toHaveLength(0)
  finish()
  await showing
  expect(findAll(mounted.root, target => target.type === 'button')).toHaveLength(0)
})

it('offers one forced retry after a first-load failure without leaking technical errors', async () => {
  const { mounted, requireSchool } = setup()
  requireSchool.mockRejectedValueOnce(new Error('GET /api/schools/private-id failed'))
  await mounted.exposed.value.show()
  await settle()
  expect(findAll(mounted.root, target => target.props.role === 'alert')).toHaveLength(1)
  expect(findAll(mounted.root, target => target.props.class === 'school-info-card')).toHaveLength(0)
  expect(text(mounted.root)).toContain('学校资料暂不可用')
  expect(text(mounted.root)).not.toContain('private-id')
  const buttons = findAll(mounted.root, target => target.type === 'button')
  expect(buttons).toHaveLength(1)
  tap(buttons[0])
  await settle(); await settle()
  expect(requireSchool).toHaveBeenLastCalledWith(undefined, true)
  expect(text(mounted.root)).toContain('海棠大学')
  expect(findAll(mounted.root, target => target.props.role === 'alert')).toHaveLength(0)
})

it('forces explicit refresh and retains only the same-scope school after a network failure', async () => {
  const { mounted, requireSchool } = setup()
  await mounted.exposed.value.show()
  requireSchool.mockRejectedValueOnce(new Error('network failure'))
  await mounted.exposed.value.refresh()
  expect(requireSchool).toHaveBeenLastCalledWith(undefined, true)
  expect(text(mounted.root)).toContain('海棠大学')
  expect(text(mounted.root)).toContain('学校资料暂未更新，请重试。')
  expect(findAll(mounted.root, target => target.type === 'button')).toHaveLength(1)
})

it('rejects a missing school name without falling back to its short name', async () => {
  const { mounted } = setup({ name: '  ', short_name: '不应显示的简称' })
  await mounted.exposed.value.show()
  expect(findAll(mounted.root, target => target.props.class === 'school-info-card')).toHaveLength(0)
  expect(text(mounted.root)).not.toContain('不应显示的简称')
  expect(text(mounted.root)).toContain('学校资料暂不可用')
})

it('clears unavailable school data through the existing error handler', async () => {
  const { mounted, requireSchool } = setup()
  await mounted.exposed.value.show()
  requireSchool.mockRejectedValueOnce(Object.assign(new Error('hidden'), { code: 'school_unavailable' }))
  await mounted.exposed.value.refresh()
  expect(scope.invalidate).toHaveBeenCalledOnce()
  expect(text(mounted.root)).not.toContain('海棠大学')
  expect(findAll(mounted.root, target => target.props.class === 'school-info-card')).toHaveLength(0)
})

it('discards pending brand assets and releases owners when the school scope changes', async () => {
  const { mounted, context, school, brandingFile, releaseBranding, clearScope } = setup({ logo_url: '/logo' })
  let finish!: (path: string) => void
  brandingFile.mockReturnValueOnce(new Promise<string>(resolve => { finish = resolve }))
  await mounted.exposed.value.show()
  await settle()
  const releases = releaseBranding.mock.calls.length
  clearScope()
  await settle()
  context.school = { ...school, id: 'other-school', name: '新学校', revision: 4 }
  await settle()
  finish('/linjian-test/old-school-logo.img')
  await settle()
  expect(releaseBranding.mock.calls.length).toBeGreaterThan(releases)
  expect(text(mounted.root)).not.toContain('海棠大学')
  expect(text(mounted.root)).toContain('新学校')
  expect(findAll(mounted.root, target => target.type === 'image').map(target => target.props.src)).toEqual(['/linjian-test/other-school-logo-4.img'])
})

it('discards a late load failure after scope loss', async () => {
  const { mounted, requireSchool, clearScope } = setup()
  let fail!: (error: Error) => void
  requireSchool.mockImplementationOnce(() => new Promise<boolean>((_resolve, reject) => { fail = reject }))
  const showing = mounted.exposed.value.show()
  clearScope()
  fail(new Error('old account failed'))
  await showing
  await settle()
  expect(text(mounted.root)).toBe('')
  expect(findAll(mounted.root, target => target.type === 'button')).toHaveLength(0)
})
