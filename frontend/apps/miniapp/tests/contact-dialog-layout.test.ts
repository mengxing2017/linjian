import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { contactDialogContentHeight, contactDialogLayout } from '../src/features/operations/contact-dialog-layout'

it('uses class-only selectors for service navigation and contact dialogs', () => {
  for (const [path, required] of [
    ['../src/features/operations/ServiceNavigationPanel.vue', '.navigation-actions .navigation-action'],
    ['../src/features/operations/CustomerContactSession.vue', '.contact-dialog .contact-action'],
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8')
    const styles = source.match(/<style scoped>([\s\S]*?)<\/style>/)?.[1] ?? ''
    expect(styles).not.toMatch(/(?:^|[,{\s])button(?:[\s.#:\[]|$)/m)
    expect(styles).toContain(required)
  }
})

it('fits short content instead of reserving an entire tall card', () => {
  expect(contactDialogLayout({ windowHeight: 720, availableHeight: 654, contentHeight: 280, hasAction: true })).toEqual({ maxHeight: 604, bodyHeight: 280, inlineAction: false })
})

it('limits only the body while reserving measured header and footer space', () => {
  expect(contactDialogLayout({ windowHeight: 568, availableHeight: 490, headerHeight: 64, footerHeight: 80, contentHeight: 1800, hasAction: true })).toEqual({ maxHeight: 477, bodyHeight: 333, inlineAction: false })
})

it('uses the native available viewport without subtracting the navigation bar again', () => {
  const layout = contactDialogLayout({ windowHeight: 720, availableHeight: 400, contentHeight: 900, hasAction: false })
  expect(layout.maxHeight).toBe(400)
  expect(layout.bodyHeight).toBe(348)
})

it('does not reserve an empty footer while loading', () => {
  const loading = contactDialogLayout({ windowHeight: 568, contentHeight: 900, hasAction: false })
  const ready = contactDialogLayout({ windowHeight: 568, contentHeight: 900, hasAction: true })
  expect(loading.bodyHeight - ready.bodyHeight).toBe(69)
})

it('keeps closing accessible and moves actions into scrollable content on extremely short windows', () => {
  const layout = contactDialogLayout({ windowHeight: 180, availableHeight: 130, contentHeight: 500, hasAction: true })
  expect(layout).toEqual({ maxHeight: 130, bodyHeight: 78, inlineAction: true })
})

it.each([undefined, 0, -1, NaN, Infinity])('has finite nonzero initial bounds when window metrics are %s', value => {
  const layout = contactDialogLayout({ windowHeight: value, availableHeight: value, headerHeight: value, footerHeight: value, contentHeight: value ?? 0, hasAction: true })
  expect(Number.isFinite(layout.maxHeight)).toBe(true)
  expect(Number.isFinite(layout.bodyHeight)).toBe(true)
  expect(layout.bodyHeight).toBeGreaterThan(0)
  expect(layout.bodyHeight).toBeLessThan(layout.maxHeight)
})

it('estimates blank notes without a spacer, preserves QR size and gives errors compact height', () => {
  const content = { width: 375, description: '账号、功能使用及问题反馈咨询', sourceNote: '', note: '', error: '' }
  const normal = contactDialogContentHeight(content)
  expect(normal).toBeGreaterThanOrEqual(200)
  expect(contactDialogContentHeight({ ...content, note: '  \n  ' })).toBe(normal)
  expect(contactDialogContentHeight({ ...content, note: '完整运营备注\n'.repeat(60) })).toBeGreaterThan(normal)
  expect(contactDialogContentHeight({ ...content, error: '二维码显示失败，请重试' })).toBeLessThan(normal)
  expect(contactDialogContentHeight({ ...content, sourceNote: '平台统一联系方式' })).toBeGreaterThan(normal)
})

it.each([320, 375, 430])('allocates visible scroll space for long content at width %s and large measured text', width => {
  const contentHeight = contactDialogContentHeight({ width, description: '咨询', sourceNote: '', note: '长备注'.repeat(100), error: '' })
  const layout = contactDialogLayout({ windowHeight: 568, contentHeight, headerHeight: 80, footerHeight: 100, hasAction: true })
  expect(layout.bodyHeight).toBeGreaterThan(0)
  expect(layout.bodyHeight + 80 + 100).toBeLessThanOrEqual(layout.maxHeight)
})
