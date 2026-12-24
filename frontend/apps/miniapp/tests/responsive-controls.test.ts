import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

it('keeps the painted publish button square and inside its dedicated touch row', () => {
  const native = source('custom-tab-bar/index.wxss')
  const circle = native.match(/\.publish-circle\s*\{([^}]+)\}/)?.[1] ?? ''
  for (const property of ['width', 'height', 'min-width', 'min-height']) {
    expect(circle.split(';').map(part => part.trim())).toContain(`${property}: var(--linjian-publish-diameter)`)
  }
  expect(circle).toContain('flex: none')
  expect(circle).not.toContain('transform')
  expect(native).toMatch(/\.nav-label\s*\{[^}]*flex: none[^}]*line-height: 20px/)
  expect(source('custom-tab-bar/index.wxml')).toMatch(/class="nav-row">\s*<button/)
})

it('keeps page clearance and native grid height in sync across the narrow layout', () => {
  const native = source('custom-tab-bar/index.wxss')
  const app = source('App.vue')
  const rowHeight = (style: string) => style.match(/--linjian-nav-row-height:\s*(\d+px)/)?.[1]
  const narrow = (style: string) => style.match(/@media \(max-width: (\d+px)\)/)?.[1]
  expect(rowHeight(native)).toBe('64px')
  expect(rowHeight(app)).toBe(rowHeight(native))
  expect(narrow(native)).toBe('239px')
  expect(narrow(app)).toBe(narrow(native))
  expect(native).toMatch(/grid-template-columns: repeat\(3, minmax\(48px, 1fr\)\)/)
  expect(app).toContain('calc(2 * var(--linjian-nav-row-height))')
  expect(source('features/community/Feed.vue')).toContain('bottom: calc(12px + var(--linjian-nav-total, 64px))')
})

it('lets feedback messages grow in the regular form flow instead of covering attachments', () => {
  const feedback = source('pages/user/features/feedback/Feedback.vue')
  const dock = feedback.match(/\.feedback-dock\s*\{([^}]+)\}/)?.[1] ?? ''
  expect(dock).toContain('flex-direction: column')
  expect(dock).not.toMatch(/position:\s*(fixed|absolute)/)
  expect(feedback).not.toContain('96px + env')
})

it('anchors detail actions at the viewport bottom on short posts while preserving page scroll', () => {
  const detail = source('pages/index/features/community/Detail.vue')
  const page = detail.match(/\.page\.detail-page\s*\{([^}]+)\}/)?.[1] ?? ''
  const actions = detail.match(/\.post-actions\s*\{([^}]+)\}/)?.[1] ?? ''
  expect(page).toContain('flex-direction: column')
  expect(page).toContain('min-height: 100vh')
  expect(page).toContain('box-sizing: border-box')
  expect(actions).toContain('position: sticky; bottom: 0')
  expect(actions).toContain('margin-top: auto')
  expect(actions).toContain('env(safe-area-inset-bottom, 0px)')
})
